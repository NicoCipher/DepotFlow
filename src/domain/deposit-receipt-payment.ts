import { readSavedDeposit, type SavedDeposit } from "./checkout-deposit.ts";
import type { SaleDepositAgreement } from "./sale-deposit-quote.ts";

export type DepositReceiptPayment = {
  drinksTotal: number;
  drinksPaid: number;
  drinksOwed: number;
  totalReceived: number;
  priorBalancePaid?: number;
  deposit: SavedDeposit;
};

export function readDepositReceiptPayment(input: {
  total: unknown; paid: unknown; balance: unknown; deposit: unknown; priorBalancePaid?: number;
}): DepositReceiptPayment | null {
  const deposit=readSavedDeposit(input.deposit);
  const {total,paid,balance,priorBalancePaid=0}=input;
  if (!deposit || typeof total!=="number" || typeof paid!=="number" || typeof balance!=="number" ||
    ![total,paid,balance,priorBalancePaid,paid+priorBalancePaid+deposit.amount].every(n=>Number.isSafeInteger(n)&&n>=0) ||
    total!==paid+balance) return null;
  return {drinksTotal:total,drinksPaid:paid,drinksOwed:balance,totalReceived:paid+priorBalancePaid+deposit.amount,...(priorBalancePaid>0?{priorBalancePaid}:{}),deposit};
}

export type ReceiptEmpties = { drink: string; crates: number; bottles: number };

export function readReceiptEmpties(value: unknown): ReceiptEmpties[] {
  if (!value || typeof value!=="object" || Array.isArray(value)) return [];
  const rows=(value as Record<string,unknown>).original_empties;
  if (!Array.isArray(rows) || rows.length<1 || rows.length>300) return [];
  const display:ReceiptEmpties[]=[];
  for (const row of rows) {
    if (!row || typeof row.drink!=="string" || !row.drink.trim() || typeof row.crates!=="number" || typeof row.bottles!=="number"
      || ![row.crates,row.bottles].every(n=>Number.isSafeInteger(n)&&n>=0) || row.crates+row.bottles<=0) return [];
    display.push({drink:row.drink,crates:row.crates,bottles:row.bottles});
  }
  return display;
}

export function receiptEmptyPieces({crates,bottles}:ReceiptEmpties) {
  return [crates ? `${crates} ${crates===1?"crate":"crates"}` : "",
    bottles ? `${bottles} matching ${bottles===1?"bottle":"bottles"}` : ""].filter(Boolean).join(" + ");
}


// These labels come from the immutable sale-time agreement, not today's rates.
export function depositAgreementReceiptTerms(agreement:SaleDepositAgreement|undefined) {
  if(!agreement) return undefined;
  return {
    pricing:agreement.pricing==="custom"?"Custom amount":"Standard prices",
    refund:agreement.refundPolicy==="per-piece"?"As each piece returns":"When the matching set returns",
  };
}
