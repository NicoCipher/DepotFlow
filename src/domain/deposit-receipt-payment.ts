import { readSavedDeposit, type SavedDeposit } from "./checkout-deposit.ts";

export type DepositReceiptPayment = {
  drinksTotal: number;
  drinksPaid: number;
  drinksOwed: number;
  totalReceived: number;
  deposit: SavedDeposit;
};

export function readDepositReceiptPayment(input: {
  total: unknown; paid: unknown; balance: unknown; deposit: unknown;
}): DepositReceiptPayment | null {
  const deposit=readSavedDeposit(input.deposit);
  const {total,paid,balance}=input;
  if (!deposit || typeof total!=="number" || typeof paid!=="number" || typeof balance!=="number" ||
    ![total,paid,balance,paid+deposit.amount].every(n=>Number.isSafeInteger(n)&&n>=0) ||
    total!==paid+balance) return null;
  return {drinksTotal:total,drinksPaid:paid,drinksOwed:balance,totalReceived:paid+deposit.amount,deposit};
}
