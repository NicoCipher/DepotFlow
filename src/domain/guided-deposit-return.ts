import type { ReceiptRow } from "./deposit-return-receipts.ts";

export const receiptRowKey = (row: ReceiptRow) => row.origin==="carry-crate" ?
  `${row.saleId}:${row.componentKey}` : `${row.saleId}:${row.productId}:${row.kind}`;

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
  let previouslyComplete: number;
  if(row.kind==="complete-set"){
    const complete=(cratesLeft:number,bottlesLeft:number)=>Math.min(
      row.originalUnits-cratesLeft,
      Math.floor((row.originalUnits*row.pockets-bottlesLeft)/row.pockets),
    );
    previouslyComplete=complete(row.cratesStillOwed,row.bottlesStillOwed);
    newlyComplete=complete(cratesStillOwed,bottlesStillOwed)-previouslyComplete;
  } else {
    newlyComplete=row.kind==="bare-crate"?input.crates:input.bottles;
    previouslyComplete=row.originalUnits-(row.kind==="bare-crate"?row.cratesStillOwed:row.bottlesStillOwed);
  }
  const additionalCredit=row.customAmount===undefined?newlyComplete*row.unitAmount:
    Number((BigInt(row.customAmount)*BigInt(previouslyComplete+newlyComplete)/BigInt(row.originalUnits))
    -(BigInt(row.customAmount)*BigInt(previouslyComplete)/BigInt(row.originalUnits)));
  return {cratesStillOwed,bottlesStillOwed,additionalCredit};
}

export function planReturnReceiptMatches(rows: ReceiptRow[],input: ReturnCounts) {
  const singles=fitReturnReceipts(rows,input).map(row=>({
    key:receiptRowKey(row), row, parts:[{row,input}],
  }));
  const combined=[] as typeof singles;
  if(input.crates>0 && input.bottles>0){
    // Combine only separately charged bare crates and loose bottles on the
    // same original sale and exact product. Never borrow across receipts.
    for(const crateRow of rows){
      if(crateRow.origin==="carry-crate"||crateRow.kind!=="bare-crate"||crateRow.cratesStillOwed<input.crates) continue;
      const bottleRow=rows.find(x=>x.saleId===crateRow.saleId && x.productId===crateRow.productId &&
        x.kind==="loose-bottle" && x.bottlesStillOwed>=input.bottles);
      if(bottleRow) combined.push({key:receiptRowKey(crateRow)+"+"+receiptRowKey(bottleRow),row:crateRow,
        parts:[{row:crateRow,input:{crates:input.crates,bottles:0}},{row:bottleRow,input:{crates:0,bottles:input.bottles}}]});
    }
  }
  return [...singles,...combined];
}

export function previewReturnPlan(plan: ReturnType<typeof planReturnReceiptMatches>[number]) {
  const totals={cratesStillOwed:0,bottlesStillOwed:0,additionalCredit:0};
  for(const {row,input} of plan.parts){
    const part=previewDepositReturn(row,input);
    if(!part) return null;
    totals.cratesStillOwed+=part.cratesStillOwed;
    totals.bottlesStillOwed+=part.bottlesStillOwed;
    totals.additionalCredit+=part.additionalCredit;
  }
  return totals;
}
