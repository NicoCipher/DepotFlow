import { isDrinkMethod, type DrinkMethod, type DrinkTender } from "./tenant-split-payment.ts";
import { MAX_TENDER_NAIRA } from "./sale-tenders.ts";

export type ExpectedMixedPreviousBalance = {paid:number;oldPaid:number;fullTenders:MixedPreviousBalanceTender[]};

export type MixedPreviousBalanceTender = {method:DrinkMethod;saleAmount:number;oldDebtAmount:number};

/** Exact versioned whole-naira allocation matching the database candidate.
 * This validates all real money received; it never infers or relabels a method. */
export function readMixedPreviousBalancePayment(raw:unknown, paid:number, oldPaid:number) {
  const valid=(value:unknown): value is number => typeof value==="number" &&
    Number.isSafeInteger(value) && value>=0 && value<=MAX_TENDER_NAIRA;
  if (!valid(paid)||!valid(oldPaid)||oldPaid<=0||paid+oldPaid>MAX_TENDER_NAIRA||
      !Array.isArray(raw)||raw.length<2||raw.length>3) return null;
  const methods=new Set<string>();
  const fullTenders:MixedPreviousBalanceTender[]=[];
  for(const row of raw){
    if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).length!==3||
      !isDrinkMethod(row.method)||methods.has(row.method)||!valid(row.saleAmount)||
      !valid(row.oldDebtAmount)||row.saleAmount+row.oldDebtAmount<=0||
      row.saleAmount+row.oldDebtAmount>MAX_TENDER_NAIRA) return null;
    methods.add(row.method);
    fullTenders.push({method:row.method,saleAmount:row.saleAmount,oldDebtAmount:row.oldDebtAmount});
  }
  fullTenders.sort((a,b)=>a.method.localeCompare(b.method));
  const drinks:DrinkTender[]=fullTenders.filter(row=>row.saleAmount>0).map(row=>({method:row.method,amount:row.saleAmount}));
  const older:DrinkTender[]=fullTenders.filter(row=>row.oldDebtAmount>0).map(row=>({method:row.method,amount:row.oldDebtAmount}));
  if(older.length<2||drinks.reduce((sum,row)=>sum+row.amount,0)!==paid||
    older.reduce((sum,row)=>sum+row.amount,0)!==oldPaid)return null;
  return {fullTenders,drinks,older,paymentMethod:drinks.length===0?"not_recorded" as const :
    drinks.length===1?drinks[0].method:"mixed" as const};
}
