import { readSplitDrinkPayment, type DrinkTender } from "./tenant-split-payment.ts";

/**
 * Saved at transaction time, never reconstructed from live customer balances.
 * Null on receipts created before account statements were introduced.
 */
export type AccountReceipt = {
  bd: number;
  saleTotal: number;
  paidSale: number;
  paidOld: number;
  collected: number;
  cd: number;
  debtPaymentReference: string | null;
  oldDebtMethod?: "cash" | "transfer" | "pos" | "mixed";
  oldDebtTenders?: DrinkTender[];
};

export function readAccountReceipt(value: unknown): AccountReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Partial<AccountReceipt>;
  const amounts = [data.bd, data.saleTotal, data.paidSale, data.paidOld, data.collected, data.cd];
  if (amounts.some((n) => !Number.isSafeInteger(n) || (n as number) < 0)) return null;
  const [bd, saleTotal, paidSale, paidOld, collected, cd] = amounts as number[];
  if (paidSale > saleTotal || paidOld > bd) return null;
  if (!Number.isSafeInteger(bd + saleTotal) || !Number.isSafeInteger(paidSale + paidOld)) return null;
  if (collected !== paidSale + paidOld || cd !== bd + saleTotal - collected) return null;
  if (data.debtPaymentReference != null &&
    (typeof data.debtPaymentReference !== "string" || data.debtPaymentReference.length > 40))
    return null;
  if (data.oldDebtMethod !== undefined && (paidOld <= 0 || !data.debtPaymentReference ||
    !["cash","transfer","pos","mixed"].includes(data.oldDebtMethod))) return null;
  // A mixed old payment is never accepted as a label alone. The frozen
  // allocation must identify the actual positive methods and exact total.
  const oldDebtTenders = data.oldDebtMethod === "mixed"
    ? readSplitDrinkPayment(data.oldDebtTenders, paidOld) : null;
  if ((data.oldDebtMethod === "mixed" && !oldDebtTenders) ||
      (data.oldDebtMethod !== "mixed" && data.oldDebtTenders !== undefined)) return null;
  return {
    bd, saleTotal, paidSale, paidOld, collected, cd,
    ...(data.oldDebtMethod ? {oldDebtMethod:data.oldDebtMethod} : {}),
    ...(oldDebtTenders ? { oldDebtTenders } : {}),
    debtPaymentReference: data.debtPaymentReference ?? null,
  };
}

export function readCheckoutAccountReceipt(value: unknown, total: unknown, paid: unknown): AccountReceipt | null {
  const account=readAccountReceipt(value);
  return account?.oldDebtMethod && account.saleTotal===total && account.paidSale===paid ? account:null;
}
