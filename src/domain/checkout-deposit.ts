import { isUuid } from "./ids.ts";
import { quoteSaleDeposit, readSaleDepositAgreement, type DepositComponent, type SaleDepositTerms, type SaleDepositAgreement } from "./sale-deposit-quote.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";
import { quoteCombinedCarryDeposit } from "./combined-carry-deposit-quote.ts";

export type CheckoutDepositRates = { revision: number; terms: SaleDepositTerms; staleCrateIds?: string[] };
export type ReviewedDeposit = { amount: number; revision: number; agreement?: SaleDepositAgreement };
export type SavedDeposit = { amount: number; method: "cash" | "transfer" | "pos"; agreement?: SaleDepositAgreement };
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

export type CheckoutDepositIssue =
  | { state: "blocked"; reason: "unavailable" | "review-empties" | "invalid" | "combined-agreement" }
  | { state: "blocked"; reason: "carrier-price"; crateTypeId: string }
  | { state: "blocked"; reason: "crate-changed" | "crate-not-set"; crateTypeId: string; productId: string }
  | { state: "blocked"; reason: "price-not-set"; kind: DepositComponent["kind"]; productId: string; crateTypeId?: string };
type CheckoutDeposit = { state: "none" } | CheckoutDepositIssue | ({ state: "ready" } & ReviewedDeposit);

export const STANDARD_CARRY_DEPOSIT = {pricing:"fixed",refundPolicy:"per-piece"} as const;
export function checkoutDeposit(required: boolean, empties: EmptiesMatchResult, rates: CheckoutDepositRates | null, agreement?: SaleDepositAgreement, carry?: unknown): CheckoutDeposit {
  if (!required || (!empties.hasShortage && carry===undefined)) return {state:"none"};
  if (!rates) return {state:"blocked",reason:"unavailable"};
  if (carry!==undefined) {
    const combinedAgreement=agreement??STANDARD_CARRY_DEPOSIT;
    const combined=quoteCombinedCarryDeposit(empties,rates.terms,carry,combinedAgreement);
    if (combined.state==="ready") return amount(combined.amount)&&rates.revision>0
      ? {state:"ready",amount:combined.amount,revision:rates.revision,agreement:combinedAgreement}
      : {state:"blocked",reason:"invalid"};
    if (combined.reason==="unsupported-agreement") return {state:"blocked",reason:"combined-agreement"};
    if (combined.reason==="unknown-carrier"||combined.reason==="invalid-carrier-rate")
      return {state:"blocked",reason:"carrier-price",crateTypeId:combined.crateTypeId};
    if (combined.reason==="unresolved-returns") return {state:"blocked",reason:"review-empties"};
    return {state:"blocked",reason:"invalid"};
  }
  const quote=quoteSaleDeposit(empties,rates.terms,agreement);
  if (quote.state==="ready") return amount(quote.amount) && rates.revision>0
    ? {state:"ready",amount:quote.amount,revision:rates.revision,...(agreement?{agreement}: {})} : {state:"blocked",reason:"invalid"};
  if (quote.reason==="unresolved-returns") return {state:"blocked",reason:"review-empties"};
  const line=empties.lines.find(x=>x.productId===quote.productId);
  if (quote.reason==="unknown-crate" && line) return {state:"blocked",
    reason:rates.staleCrateIds?.includes(line.crateTypeId) ? "crate-changed":"crate-not-set",
    crateTypeId:line.crateTypeId,productId:line.productId};
  if (quote.reason==="price-missing"&&line&&quote.kind) return {state:"blocked",reason:"price-not-set",
    productId:line.productId,kind:quote.kind,...(quote.kind==="loose-bottle"?{}:{crateTypeId:line.crateTypeId})};
  return {state:"blocked",reason:"invalid"};
}

/** A carry-deposit sale may open Review only after its fresh quote agrees
 * with the quote that the seller used in Payment. No legacy carry exception. */
export function combinedCarryReviewMatches(input: {
  enabled: boolean;
  requiredBefore: boolean;
  requiredAfter: boolean;
  previous: { state: "none" | "blocked" } | ({state:"ready"} & ReviewedDeposit);
  empties: EmptiesMatchResult;
  rates: CheckoutDepositRates | null;
  carry: unknown;
  agreement: SaleDepositAgreement | null | undefined;
}): boolean {
  const {enabled,requiredBefore,requiredAfter,previous,empties,rates,carry,agreement}=input;
  if (!enabled || requiredBefore!==requiredAfter || previous.state!=="ready" ||
      agreement?.refundPolicy!=="per-piece" || !Array.isArray(carry) || !carry.length) return false;
  const fresh=checkoutDeposit(true,empties,rates,agreement,carry);
  return fresh.state==="ready" && fresh.amount===previous.amount &&
    fresh.revision===previous.revision;
}

export function depositCheckoutIssueText(issue: CheckoutDepositIssue, crateName?: string): string {
  const crate=crateName||"This crate";
  switch (issue.reason) {
    case "crate-changed": return `Review the deposit price for ${crate}. Its crate setup changed.`;
    case "crate-not-set": return `Set a deposit price for ${crate}.`;
    case "carrier-price": return `Review the saved deposit price for the separate carry crate (${crate}).`;
    case "combined-agreement": return "For a separate carry crate, choose refund as each piece returns.";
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
  const agreement=v.agreement===undefined?undefined:readSaleDepositAgreement(v.agreement);
  if (agreement===null || (agreement?.pricing==="custom" && agreement.customAmount!==v.amount)) return null;
  return amount(v.amount) && (v.method==="cash" || v.method==="transfer" || v.method==="pos")
    ? {amount:v.amount,method:v.method,...(agreement?{agreement}: {})} : null;
}

/** The exact confirmed carry/deposit terms retained with an uncertain request.
 * Recovery never re-quotes from changed customer or depot rates. */
export type CarryDepositProof = ReviewedDeposit & {
  method: SavedDeposit["method"];
  agreement: SaleDepositAgreement;
  intent?: "one-off";
};
export function readCarryDepositProof(value: unknown): CarryDepositProof|null {
  const saved=readSavedDeposit(value);
  if (!saved || saved.agreement?.refundPolicy!=="per-piece" || !value ||
      typeof value!=="object" || Array.isArray(value)) return null;
  const row=value as Record<string,unknown>;
  if (!Number.isSafeInteger(row.revision) || Number(row.revision)<=0 ||
      (row.intent!==undefined && row.intent!=="one-off")) return null;
  return {...saved,agreement:saved.agreement,revision:Number(row.revision),
    ...(row.intent==="one-off"?{intent:"one-off" as const}:{})};
}
