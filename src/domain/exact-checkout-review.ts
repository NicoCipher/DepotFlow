import { isUuid } from "./ids.ts";
import { quoteExactCheckoutLine, settleExactCheckoutQuote, settlePerLineCheckoutQuote } from "./exact-checkout-price.ts";
import { MAX_CHECKOUT_KOBO, readCheckoutKobo } from "./checkout-kobo.ts";
import { saleProductSetupIssue, type SaleProduct, type SaleQuantity } from "./sale-builder.ts";
import { toBottles, validateStock } from "./quantity.ts";

export const LEGACY_BASKET_PRICE_VERSION = "exact-naira10-up-v3";
export const EXACT_CHECKOUT_PRICE_VERSION = "exact-naira10-per-line-v4";
export type ExactCheckoutPriceVersion = typeof LEGACY_BASKET_PRICE_VERSION | typeof EXACT_CHECKOUT_PRICE_VERSION;
export type ExactReviewSelection = {
  productId: string;
  mode: "retail" | "wholesale";
  quantity: SaleQuantity;
};

/** Quote from a freshly authorized catalogue, not from client prices. The
 * future atomic writer must independently verify these prices and stock. */
export function reviewExactCheckout(
  selections: readonly ExactReviewSelection[], products: readonly SaleProduct[],
  version: ExactCheckoutPriceVersion = EXACT_CHECKOUT_PRICE_VERSION,
) {
  return quoteReviewedCheckout(selections, products, version, false);
}

/**
 * Draft-only entry point for a future writer that understands separate price modes.
 * Do not route a real save here until its stock, empties and receipt contract is ready.
 */
export function reviewMixedRetailWholesaleCheckout(
  selections: readonly ExactReviewSelection[], products: readonly SaleProduct[],
) {
  return quoteReviewedCheckout(selections, products, EXACT_CHECKOUT_PRICE_VERSION, true);
}

function quoteReviewedCheckout(
  selections: readonly ExactReviewSelection[], products: readonly SaleProduct[],
  version: ExactCheckoutPriceVersion, allowTwoPriceModes: boolean,
) {
  const key = (line: ExactReviewSelection) => allowTwoPriceModes
    ? JSON.stringify([line.productId, line.mode])
    : line.productId;
  if (selections.length < 1 || selections.length > 100 ||
      new Set(selections.map(key)).size !== selections.length)
    throw new Error("Check the drinks in this sale.");
  const catalogue = new Map(products.map(p => [p.id, p]));
  const bottlesByProduct = new Map<string, number>();
  const q = selections.map(({ productId, mode, quantity }) => {
    const product = catalogue.get(productId);
    if (!isUuid(productId) || !product || (mode !== "wholesale" && mode !== "retail"))
      throw new Error("Choose a drink from this depot.");
    const invalid = saleProductSetupIssue(product);
    if (invalid) throw new Error(invalid);
    if (product.available === null) throw new Error("Stock has not been counted for this drink yet.");
    const ratio = quoteExactCheckoutLine(product, quantity, mode);
    const { crates, fraction, bottles } = quantity;
    const eighths = quantity.eighths ?? 0;
    const totalBottles = toBottles(crates + (eighths ? eighths / 8 : fraction / 4), product.bottles_per_crate, bottles);
    const combinedBottles = (bottlesByProduct.get(productId) ?? 0) + totalBottles;
    const stock = validateStock(combinedBottles, product.available);
    if (!stock.valid) throw new Error(stock.message);
    bottlesByProduct.set(productId, combinedBottles);
    return {
      ratio,
      line: {
        productId, mode, quantity: { crates, fraction, eighths, bottles }, totalBottles,
        expected: {
          full: product.full_crate_price, half: product.half_crate_price, quarter: product.quarter_crate_price,
          bottle: product.bottle_price, size: product.bottles_per_crate, crate: product.crate_type_id,
          returnable: product.bottles_returnable, bottleType: product.bottle_type, stock: product.available,
        },
      },
    };
  });
  const settle = version === LEGACY_BASKET_PRICE_VERSION ? settleExactCheckoutQuote : settlePerLineCheckoutQuote;
  const quote = settle(q.map(line => line.ratio));
  if (quote.totalKobo > MAX_CHECKOUT_KOBO) throw new Error("Sale total is too large.");
  return {
    priceVersion: version,
    totalKobo: quote.totalKobo.toString(),
    subtotalKobo: quote.subtotalKobo.toString(),
    roundingKobo: quote.roundingKobo.toString(),
    lines: q.map(({line}, i) => ({ ...line, lineKobo: quote.lineKobo[i].toString() })),
  };
}

export type ExactTender = {
  method: "cash" | "transfer" | "pos";
  saleKobo: string;
  priorDebtKobo: string;
};

/** Amounts use digit-only kobo at internal boundaries. This is an exact
 * settlement check, not permission to record a sale or mutate a balance. */
export function settleExactCheckoutPayment(input: {
  totalKobo: string;
  confirmedPriorDebtKobo: string;
  depositKobo: string;
  tenders: readonly ExactTender[];
  walkIn: boolean;
}) {
  const total = readCheckoutKobo(input.totalKobo);
  const priorDebt = readCheckoutKobo(input.confirmedPriorDebtKobo);
  const deposit = readCheckoutKobo(input.depositKobo);
  if (input.tenders.length > 3) throw new Error("Check the payment methods.");
  const methods = new Set<string>();
  let paidSale = BigInt(0);
  let paidPriorDebt = BigInt(0);
  let priorDebtMethods = 0;
  for (const { method, saleKobo, priorDebtKobo } of input.tenders) {
    if (!["cash", "transfer", "pos"].includes(method) || methods.has(method))
      throw new Error("Check the payment methods.");
    methods.add(method);
    const sale = readCheckoutKobo(saleKobo);
    const debt = readCheckoutKobo(priorDebtKobo);
    if (sale + debt === BigInt(0)) throw new Error("Remove any unused payment method.");
    if (debt > BigInt(0)) priorDebtMethods++;
    paidSale += sale;
    paidPriorDebt += debt;
  }
  if (paidSale > total || paidPriorDebt > priorDebt || priorDebtMethods > 1)
    throw new Error("Check what was paid for the sale and previous balance.");
  if (input.walkIn && (total === BigInt(0) || paidSale !== total || paidPriorDebt !== BigInt(0) ||
    deposit !== BigInt(0) || methods.size !== 1))
    throw new Error("A walk-in sale needs one full payment and no deposit.");
  if (paidSale + paidPriorDebt + deposit > MAX_CHECKOUT_KOBO ||
      total - paidSale + priorDebt - paidPriorDebt > MAX_CHECKOUT_KOBO)
    throw new Error("That amount is too large.");
  return {
    salePaidKobo: paidSale.toString(),
    saleDueKobo: (total - paidSale).toString(),
    priorDebtPaidKobo: paidPriorDebt.toString(),
    moneyDueKobo: (total - paidSale + priorDebt - paidPriorDebt).toString(),
    collectKobo: (paidSale + paidPriorDebt + deposit).toString(),
  };
}
