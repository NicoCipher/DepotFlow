import { type AccountReceipt } from "./account-receipt.ts";
import { isDrinkMethod, type DrinkTender } from "./tenant-split-payment.ts";
import { MAX_TENDER_NAIRA } from "./sale-tenders.ts";

export type VerifiedMixedPreviousBalanceTenders = {
  drinks: DrinkTender[];
  oldDebt: DrinkTender[];
};

/** Use the actual immutable receipt rows, not merely the account snapshot.
 * Preserve today's and earlier-debt allocations separately in all views. */
export function readMixedPreviousBalanceReceiptTenders(
  raw: unknown, account: AccountReceipt, saleMethod: unknown,
): VerifiedMixedPreviousBalanceTenders | null {
  if (account.oldDebtMethod !== "mixed" || !account.oldDebtTenders ||
      !Array.isArray(raw) || raw.length < 2 || raw.length > 3) return null;
  const seen = new Set<string>();
  const drinks: DrinkTender[] = [];
  const oldDebt: DrinkTender[] = [];
  let paidSale = 0;
  let paidOld = 0;
  const validAmount = (n: unknown): n is number => typeof n === "number" &&
    Number.isSafeInteger(n) && n >= 0 && n <= MAX_TENDER_NAIRA;
  for (const row of raw) {
    if (!row || typeof row !== "object" || Array.isArray(row) ||
        !isDrinkMethod(row.method) || seen.has(row.method) ||
        !validAmount(row.amount) || !validAmount(row.saleAmount) || !validAmount(row.oldDebtAmount) ||
        row.amount <= 0 || row.amount !== row.saleAmount + row.oldDebtAmount) return null;
    seen.add(row.method);
    paidSale += row.saleAmount;
    paidOld += row.oldDebtAmount;
    if (row.saleAmount) drinks.push({method: row.method, amount: row.saleAmount});
    if (row.oldDebtAmount) oldDebt.push({method: row.method, amount: row.oldDebtAmount});
  }
  const order = (a: DrinkTender, b: DrinkTender) => a.method.localeCompare(b.method);
  drinks.sort(order);
  oldDebt.sort(order);
  const expectedMethod = drinks.length === 0 ? "not_recorded" :
    drinks.length === 1 ? drinks[0].method : "mixed";
  if (paidSale !== account.paidSale || paidOld !== account.paidOld ||
      paidSale + paidOld !== account.collected || paidSale + paidOld > MAX_TENDER_NAIRA ||
      expectedMethod !== saleMethod ||
      JSON.stringify(oldDebt) !== JSON.stringify([...account.oldDebtTenders].sort(order))) return null;
  return {drinks, oldDebt};
}

/** Owner Records also matches each old leg to the exact linked payment ID.
 * All rows were read only for the owner's validated page of sale IDs. */
export function readMixedPreviousBalanceLedgerTenders(
  rows: readonly {sale_id:string;method:string;sale_amount:number;old_debt_amount:number;old_debt_payment_id:string|null}[],
  account: AccountReceipt, saleMethod: unknown, saleId: string, paymentId: string,
): VerifiedMixedPreviousBalanceTenders | null {
  if (!saleId || !paymentId || rows.some(row=>row.sale_id!==saleId ||
    (row.old_debt_amount>0 ? row.old_debt_payment_id!==paymentId : row.old_debt_payment_id!==null))) return null;
  return readMixedPreviousBalanceReceiptTenders(rows.map(row=>({
    method:row.method,saleAmount:row.sale_amount,oldDebtAmount:row.old_debt_amount,
    amount:row.sale_amount+row.old_debt_amount,
  })),account,saleMethod);
}
