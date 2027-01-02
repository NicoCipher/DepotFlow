import { isUuid } from "./ids.ts";
import type { DraftLine } from "./sale-builder.ts";
type Line = {total_bottles:number;whole_crates:number;bottles_per_crate:number;amount:number};
type RateSplit={crates:number;crateRate:number;bottles:number;bottleRate:number;rounding:number};

/** Only a frozen, internally consistent rate split may appear on a receipt. */
export function readLooseRetailReceipt(value:unknown, line:Line):RateSplit|null {
  if(value===undefined) return null;
  if(!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Could not verify the saved loose-bottle price.");
  const m=value as RateSplit;
  if(![m.crates,m.crateRate,m.bottles,m.bottleRate,m.rounding].every(Number.isSafeInteger) ||
    m.crates<1||m.bottles<1||m.crateRate<0||m.bottleRate<0||m.rounding<0||m.rounding>=5 ||
    m.crates!==line.whole_crates || m.crates*line.bottles_per_crate+m.bottles!==line.total_bottles ||
    m.crates*m.crateRate+m.bottles*m.bottleRate+m.rounding!==line.amount ||
    line.amount%5!==0) throw new Error("Could not verify the saved loose-bottle price.");
  return {crates:m.crates,crateRate:m.crateRate,bottles:m.bottles,bottleRate:m.bottleRate,rounding:m.rounding};
}
export function looseRetailReceiptLabel(value:unknown,line:Line,format:(amount:number)=>string) {
  const split=readLooseRetailReceipt(value,line);
  return split ? [`${split.crates} crate${split.crates===1?"":"s"} × ${format(split.crateRate)} wholesale`,
    `${split.bottles} bottle${split.bottles===1?"":"s"} × ${format(split.bottleRate)} retail`,
    ...(split.rounding?[ `Rounding +${format(split.rounding)}`]:[])].join(" · ") : null;
}


type OwnerRateSplit={itemId:string;productId:string;looseRetailPricing:RateSplit};
export function readOwnerLooseRetailItems(value:unknown):OwnerRateSplit[] {
  if(value===undefined) return [];
  if(!Array.isArray(value)||!value.length||value.length>100) throw new Error("Could not verify the saved loose-bottle pricing.");
  const rows=value.map(row=>{
    if(!row||typeof row!=="object"||Array.isArray(row)||!isUuid(row.itemId)||!isUuid(row.productId)||!row.looseRetailPricing) throw new Error("Could not verify the saved loose-bottle pricing.");
    return {itemId:row.itemId,productId:row.productId,looseRetailPricing:row.looseRetailPricing as RateSplit};
  });
  if(new Set(rows.map(row=>row.itemId)).size!==rows.length || new Set(rows.map(row=>row.productId)).size!==rows.length) throw new Error("Could not verify the saved loose-bottle pricing.");
  return rows;
}
export function expectedLooseRetailItems(lines:readonly DraftLine[]) {
  return lines.filter(line=>line.loosePriceMode!==undefined).map(line=>{
    const q=line.quantity,e=line.reviewExpected;
    if(line.loosePriceMode!=="retail" || line.priceMode!=="wholesale" || !e || q.crates<1 || q.bottles<1 || q.fraction || q.eighths || e.full===null || e.bottle===null)
      throw new Error("Check the original loose-bottle prices.");
    const unrounded=q.crates*e.full+q.bottles*e.bottle;
    const amount=Math.ceil(unrounded/5)*5;
    const split=readLooseRetailReceipt({crates:q.crates,crateRate:e.full,bottles:q.bottles,bottleRate:e.bottle,rounding:amount-unrounded},{whole_crates:q.crates,total_bottles:q.crates*e.size+q.bottles,bottles_per_crate:e.size,amount});
    if(!split||!isUuid(line.productId)) throw new Error("Check the original loose-bottle prices.");
    return {productId:line.productId,looseRetailPricing:split};
  });
}
export type ExpectedLooseRetailItems=ReturnType<typeof expectedLooseRetailItems>;
export function matchesExpectedLooseRetailItems(raw:unknown,expected:ExpectedLooseRetailItems) {
  try {
    const rows=readOwnerLooseRetailItems(raw);
    if(rows.length!==expected.length) return false;
    return expected.every(want=>{
      const actual=rows.find(row=>row.productId===want.productId);
      const a=actual?.looseRetailPricing,b=want.looseRetailPricing;
      return !!a&&Object.keys(a).length===5&&a.crates===b.crates&&a.crateRate===b.crateRate&&a.bottles===b.bottles&&a.bottleRate===b.bottleRate&&a.rounding===b.rounding;
    });
  } catch{return false;}
}
