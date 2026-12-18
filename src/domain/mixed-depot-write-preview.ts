import { EXACT_CHECKOUT_PRICE_VERSION, reviewMixedRetailWholesaleCheckout } from "./exact-checkout-review.ts";
import { actualEmptiesFromMatch, assertAllReturnedConfirmed, assertSaleEmptiesResolved, matchMixedSaleEmpties } from "./sale-empties.ts";
import { prepareReviewedDepotSaleLines, readDepotSaleQuantity } from "./shared-depot-checkout.ts";
import { confirmedSaleLineMode } from "./sale-pricing-choice.ts";
import { reviewedLine, type SaleCatalog, type SaleDraft } from "./sale-builder.ts";

/**
 * Test-copy payload adapter only. The live action and writer still use
 * their existing contracts. No RPC, authorisation or ledger effects here.
 */
export function previewMixedDepotWrite(draft: SaleDraft, fresh: SaleCatalog) {
  if (draft.step !== "review") throw new Error("Review the sale before recording it.");
  if (new Set(draft.lines.map(line => line.productId)).size === draft.lines.length)
    throw new Error("This sale does not have two price modes for one drink.");
  const quote = reviewMixedRetailWholesaleCheckout(draft.lines.map(line => {
    const mode = confirmedSaleLineMode(line);
    if (!mode) throw new Error("Confirm the prices for each drink.");
    return {productId: line.productId, mode, quantity: line.quantity};
  }), fresh.products);
  const wire = prepareReviewedDepotSaleLines(draft.lines, quote);
  const empties = matchMixedSaleEmpties(draft, fresh);
  assertAllReturnedConfirmed(draft, empties);
  assertSaleEmptiesResolved(empties);
  // Product-only manual replacement decisions have no line identity in the
  // existing RPC. Don't silently discard them or apply them to both lines.
  if (empties.decisions.length) throw new Error("Review the replacement empties for each drink line.");
  const actual = actualEmptiesFromMatch(draft, empties);
  return {
    quotedTotalKobo: quote.totalKobo,
    lines: quote.lines.map((line, index) => {
      const reviewed = wire[index];
      const verifiedTerms = reviewed.reviewed;
      if ((Object.keys(verifiedTerms) as (keyof typeof verifiedTerms)[]).some(key => line.expected[key] !== verifiedTerms[key]))
        throw new Error("A drink's price or setup changed. Review the sale again.");
      const physical = empties.lines[index];
      if (!physical || physical.productId !== line.productId)
        throw new Error("Review the returned empties for each drink line.");
      return { productId: line.productId, quantity: line.quantity, mode: line.mode,
        priceVersion: quote.priceVersion, quotedTotalKobo: quote.totalKobo,
        cratesTaken: physical.cratesOut, returnedCrates: physical.cratesSettled,
        returnedBottles: physical.bottlesSettled, expected: line.expected };
    }),
    returnedCrates: actual.crates,
    returnedBottles: actual.bottles,
  };
}

/** Translate the mixed browser submission back to a candidate draft using
 * authoritative depot products. Reject legacy/partial quotes instead of
 * guessing modes or silently accepting a newer price. The caller still owns
 * membership, payment and request checks. */
export function previewMixedDepotSubmission(
  draft: Omit<SaleDraft, "lines">,
  submitted: readonly (Omit<ReturnType<typeof prepareReviewedDepotSaleLines>[number], "priceVersion"> & {priceVersion?: unknown})[],
  fresh: SaleCatalog,
) {
  const byId = new Map(fresh.products.map(product => [product.id, product]));
  const lines = submitted.map(line => {
    const product = byId.get(line.productId);
    const quantity = readDepotSaleQuantity(line);
    if (!product || !quantity || (line.mode !== "retail" && line.mode !== "wholesale") ||
        line.priceVersion !== EXACT_CHECKOUT_PRICE_VERSION ||
        typeof line.quotedTotalKobo !== "string" || !line.reviewed ||
        typeof line.reviewed !== "object" || Array.isArray(line.reviewed))
      throw new Error("Review each drink’s price and quantity before saving.");
    const reviewed = reviewedLine({ productId: line.productId, quantity,
      priceMode: line.mode, confirmedPriceMode: line.mode }, product);
    if (!reviewed.reviewExpected ||
        (Object.keys(line.reviewed) as (keyof typeof line.reviewed)[]).some(
          key => line.reviewed[key] !== reviewed.reviewExpected?.[key]) ||
        Object.keys(reviewed.reviewExpected).filter(key => key !== "stock").some(
          key => !Object.prototype.hasOwnProperty.call(line.reviewed, key)))
      throw new Error("A drink's price or setup changed. Review the sale again.");
    return reviewed;
  });
  const write = previewMixedDepotWrite({ ...draft, lines }, fresh);
  if (submitted.some(line => line.quotedTotalKobo !== write.quotedTotalKobo))
    throw new Error("The sale total changed. Review the sale again.");
  return write;
}
