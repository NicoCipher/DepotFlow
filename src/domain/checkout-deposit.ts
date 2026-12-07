import { isUuid } from "./ids.ts";
import { quoteSaleDeposit, type DepositComponent, type SaleDepositTerms } from "./sale-deposit-quote.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";
import { saleProductSetupIssue, type SaleProduct } from "./sale-builder.ts";

export type CheckoutDepositRates = { revision: number; terms: SaleDepositTerms; staleCrateIds?: string[] };
export type ReviewedDeposit = { amount: number; revision: number };
export type SavedDeposit = { amount: number; method: "cash" | "transfer" | "pos" };
const amount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2147483647;
const optionalAmount = (n: unknown): n is number | null => n === null || amount(n);

export function readCheckoutDepositRates(value: unknown): CheckoutDepositRates | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string,unknown>;
  if (!Number.isSafeInteger(v.revision) || Number(v.revision) < 0 || typeof v.packagingChanged !== "boolean" ||
    !optionalAmount(v.bottleAmount) || !Array.isArray(v.crates) || v.crates.length > 200) return null;
  const ids = new Set<string>();
  const crates: Array<SaleDepositTerms["crates"][number]> = [];
  for (const row of v.crates) {
    if (!row || typeof row !== "object" || !isUuid(row.crateTypeId) || ids.has(row.crateTypeId)
        || !Number.isInteger(row.pockets) || row.pockets < 1 || row.pockets > 120
        || !optionalAmount(row.completeAmount) || !optionalAmount(row.crateOnlyAmount)) return null;
    ids.add(row.crateTypeId);
    crates.push({crateTypeId:row.crateTypeId,pockets:row.pockets,completeAmount:row.completeAmount,crateOnlyAmount:row.crateOnlyAmount});
  }
  const stale = v.staleCrateIds;
  if (stale === undefined) {
    // Older drafts did not identify stale rates. Never infer that they are valid.
    if (v.packagingChanged || Number(v.revision) < 1) return null;
    return {revision:Number(v.revision),terms:{bottleAmount:v.bottleAmount,crates}};
  }
  if (!Array.isArray(stale) || stale.length + crates.length > 200 || new Set(stale).size !== stale.length ||
      stale.some(id=>typeof id!=="string"||!isUuid(id)||ids.has(id)) || v.packagingChanged !== (stale.length > 0) ||
      (Number(v.revision)===0&&(stale.length||crates.length||v.bottleAmount!==null))) return null;
  return {revision:Number(v.revision),terms:{bottleAmount:v.bottleAmount,crates},staleCrateIds:stale};
}

/** Advisory only: the per-sale quote is still authoritative for shortages. */
export function depositPriceAttention(products: readonly SaleProduct[], rates: CheckoutDepositRates | null):
  "missing" | "unavailable" | null {
  const available = products.filter(p => (p.available ?? 0) > 0 && !saleProductSetupIssue(p));
  const sellsBottlesWithReturns = available.some(p => p.bottles_returnable);
  const crateProducts = available.filter(p =>
    p.full_crate_price !== null && (p.available ?? 0) >= p.bottles_per_crate && isUuid(p.crate_type_id),
  );
  if (!sellsBottlesWithReturns && !crateProducts.length) return null;
  if (!rates) return "unavailable";

  const prices = new Map(rates.terms.crates.map(rate => [rate.crateTypeId, rate]));
  if (sellsBottlesWithReturns && rates.terms.bottleAmount === null) return "missing";
  for (const p of crateProducts) {
    const price = prices.get(p.crate_type_id);
    if (!price || price.pockets !== p.bottles_per_crate || price.crateOnlyAmount === null ||
      (p.bottles_returnable && price.completeAmount === null)) return "missing";
  }
  return null;
}

export type CheckoutDepositIssue =
  | { state: "blocked"; reason: "unavailable" | "review-empties" | "invalid" }
  | { state: "blocked"; reason: "crate-changed" | "crate-not-set"; crateTypeId: string; productId: string }
  | { state: "blocked"; reason: "price-not-set"; kind: DepositComponent["kind"]; productId: string; crateTypeId?: string };
type CheckoutDeposit = { state: "none" } | CheckoutDepositIssue | ({ state: "ready" } & ReviewedDeposit);

export function checkoutDeposit(required: boolean, empties: EmptiesMatchResult, rates: CheckoutDepositRates | null): CheckoutDeposit {
  if (!required || !empties.hasShortage) return {state:"none"};
  if (!rates) return {state:"blocked",reason:"unavailable"};
  const quote=quoteSaleDeposit(empties,rates.terms);
  if (quote.state==="ready") return amount(quote.amount) && rates.revision>0
    ? {state:"ready",amount:quote.amount,revision:rates.revision} : {state:"blocked",reason:"invalid"};
  if (quote.reason==="unresolved-returns") return {state:"blocked",reason:"review-empties"};
  const line=empties.lines.find(x=>x.productId===quote.productId);
  if (quote.reason==="unknown-crate" && line) return {state:"blocked",
    reason:rates.staleCrateIds?.includes(line.crateTypeId) ? "crate-changed":"crate-not-set",
    crateTypeId:line.crateTypeId,productId:line.productId};
  if (quote.reason==="price-missing"&&line&&quote.kind) return {state:"blocked",reason:"price-not-set",
    productId:line.productId,kind:quote.kind,...(quote.kind==="loose-bottle"?{}:{crateTypeId:line.crateTypeId})};
  return {state:"blocked",reason:"invalid"};
}

export function depositCheckoutIssueText(issue: CheckoutDepositIssue, crateName?: string): string {
  const crate=crateName||"This crate";
  switch (issue.reason) {
    case "crate-changed": return `Review the deposit price for ${crate}. Its crate setup changed.`;
    case "crate-not-set": return `Set a deposit price for ${crate}.`;
    case "price-not-set":
      if(issue.kind==="loose-bottle")return "Set the deposit price for one missing bottle.";
      return `${crate} needs a price for ${issue.kind==="bare-crate"?"the crate only":"the crate and all its bottles"}.`;
    case "review-empties": return "Check the returned empties before taking a deposit.";
    case "unavailable": return "Deposit prices aren’t available. Refresh prices before collecting payment.";
    case "invalid": return "Couldn’t calculate this deposit. Review the drinks and returned empties.";
  }
}

export function readSavedDeposit(value: unknown): SavedDeposit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v=value as Record<string,unknown>;
  return amount(v.amount) && (v.method==="cash" || v.method==="transfer" || v.method==="pos")
    ? {amount:v.amount,method:v.method} : null;
}
