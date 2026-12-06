import type { ReceiptRow } from "./deposit-return-receipts.ts";

export const receiptRowKey = (row: ReceiptRow) => `${row.saleId}:${row.productId}:${row.kind}`;

const whole = (s: string) => {
  const v=s.trim();
  if (v==="") return 0;
  return /^\d{1,9}$/.test(v) ? Number(v) : null;
};

export function readReturnCounts(crateText: string,bottleText: string): ReturnCounts | {error:string} {
  const crates=whole(crateText),bottles=whole(bottleText);
  if (crates===null||bottles===null) return {error:"Use whole numbers for crates and bottles."} as const;
  if (crates+bottles===0) return {error:"Enter at least one crate or bottle."} as const;
  return {crates,bottles} as const;
}

export type ReturnCounts = {crates:number;bottles:number};

export function fitReturnReceipts(rows: ReceiptRow[],input: ReturnCounts) {
  return rows.filter(row=>input.crates<=row.cratesStillOwed && input.bottles<=row.bottlesStillOwed);
}

export function previewDepositReturn(row: ReceiptRow,input: ReturnCounts) {
  const cratesStillOwed=row.cratesStillOwed-input.crates;
  const bottlesStillOwed=row.bottlesStillOwed-input.bottles;
  if (cratesStillOwed<0||bottlesStillOwed<0) return null;
  let newlyComplete: number;
  if(row.kind==="complete-set"){
    const complete=(cratesLeft:number,bottlesLeft:number)=>Math.min(
      row.originalUnits-cratesLeft,
      Math.floor((row.originalUnits*row.pockets-bottlesLeft)/row.pockets),
    );
    newlyComplete=complete(cratesStillOwed,bottlesStillOwed)-complete(row.cratesStillOwed,row.bottlesStillOwed);
  } else {
    newlyComplete=row.kind==="bare-crate"?input.crates:input.bottles;
  }
  return {cratesStillOwed,bottlesStillOwed,additionalCredit:newlyComplete*row.unitAmount};
}
