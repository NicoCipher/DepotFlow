import { isUuid } from "./ids.ts";
import { quoteSaleDeposit, type SaleDepositTerms } from "./sale-deposit-quote.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";

export type CheckoutDepositRates = { revision: number; terms: SaleDepositTerms };
export type ReviewedDeposit = { amount: number; revision: number };
export type SavedDeposit = { amount: number; method: "cash" | "transfer" | "pos" };
const amount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2147483647;
const optionalAmount = (n: unknown): n is number | null => n === null || amount(n);

export function readCheckoutDepositRates(value: unknown): CheckoutDepositRates | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string,unknown>;
  if (!Number.isSafeInteger(v.revision) || Number(v.revision) < 1 || v.packagingChanged !== false ||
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
  return {revision:Number(v.revision),terms:{bottleAmount:v.bottleAmount,crates}};
}

export function checkoutDeposit(required: boolean, empties: EmptiesMatchResult, rates: CheckoutDepositRates | null):
  {state:"none"} | {state:"blocked"} | ({state:"ready"} & ReviewedDeposit) {
  if (!required || !empties.hasShortage) return {state:"none"};
  if (!rates) return {state:"blocked"};
  const quote=quoteSaleDeposit(empties,rates.terms);
  return quote.state==="ready" && amount(quote.amount)
    ? {state:"ready",amount:quote.amount,revision:rates.revision} : {state:"blocked"};
}

export function readSavedDeposit(value: unknown): SavedDeposit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v=value as Record<string,unknown>;
  return amount(v.amount) && (v.method==="cash" || v.method==="transfer" || v.method==="pos")
    ? {amount:v.amount,method:v.method} : null;
}
