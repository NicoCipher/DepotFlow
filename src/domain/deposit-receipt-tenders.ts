export type ReceiptDrinkTender = {method:"cash"|"transfer"|"pos";amount:number};

export function readDepositDrinkTenders(raw: unknown, drinksPaid: number): ReceiptDrinkTender[] | null {
  if (!Number.isSafeInteger(drinksPaid) || drinksPaid<=0 || !Array.isArray(raw) || raw.length<2 || raw.length>3) return null;
  const methods=new Set<string>();
  const result:ReceiptDrinkTender[]=[];
  let sum=0;
  for(const row of raw) {
    if (!row || typeof row!=="object" || (row.method!=="cash" && row.method!=="transfer" && row.method!=="pos") ||
      methods.has(row.method) || !Number.isSafeInteger(row.amount) || row.amount<=0 ||
      row.saleAmount!==row.amount || row.oldDebtAmount!==0) return null;
    methods.add(row.method);
    sum+=row.amount;
    if (!Number.isSafeInteger(sum) || sum>drinksPaid) return null;
    result.push({method:row.method,amount:row.amount});
  }
  return sum===drinksPaid ? result : null;
}

export function receiptItemsMatchTotal(values: readonly unknown[], total: number) {
  let sum=0;
  if (values.length===0 || !Number.isSafeInteger(total) || total<0) return false;
  for (const value of values) {
    if (typeof value!=="number" || !Number.isSafeInteger(value) || value<0) return false;
    sum+=value;
    if (!Number.isSafeInteger(sum) || sum>total) return false;
  }
  return sum===total;
}
