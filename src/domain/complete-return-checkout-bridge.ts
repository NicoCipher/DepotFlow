import {isUuid} from "./ids.ts";

export type ObservedCompleteReturn = {
  version:number; owedProductId:string; offeredCatalogueId:string;
  crateTypeId:string; bottles:string[];
};
type ReviewedReturnOption = {
  /** From the depot's authorized review, not from an editable label. */
  version:number; owedProductId:string; offeredCatalogueId:string; crateTypeId:string;
  incomingPockets:number; outgoingPockets:number; compatibleBottleIds:readonly string[];
  /** All local stock aliases for the actual incoming bottles, including a catalogue-only key. */
  incomingStockKeys:readonly string[];
};
type SaleSealedLine = {
  productId:string; quantity:{crates:number;fraction:number;bottles:number;eighths?:number};
  cratesTaken:number; returnedCrates:number; returnedBottles:number;
  emptyDecisions?:readonly unknown[];
};
type OrdinaryReturns = {
  crates:readonly {crateTypeId:string;quantity:number}[];
  bottles:readonly {bottleType:string;quantity:number}[];
};

const positive=(q:number)=>Number.isSafeInteger(q)&&q>0&&q<=120;

/** After the ordinary matcher has handled all unswapped sale lines, add the
 * observed set to the one matching line. This does not accept an unmatched
 * bottle or convert it into money. The database verifies the scoped policy
 * and the physical stock post independently in the sale transaction. */
export function sealCompleteReturnOnSale<L extends SaleSealedLine>(
  lines:readonly L[], ordinary:OrdinaryReturns, option:ReviewedReturnOption,
  observed:ObservedCompleteReturn,
):readonly (L & {completeReturnSet?:ObservedCompleteReturn})[] {
  if(!Number.isSafeInteger(option.version)||option.version<1||option.version!==observed.version||
     !isUuid(option.owedProductId)||!isUuid(option.offeredCatalogueId)||!isUuid(option.crateTypeId)||
     option.owedProductId!==observed.owedProductId||option.offeredCatalogueId!==observed.offeredCatalogueId||
     option.crateTypeId!==observed.crateTypeId) throw new Error("The return option changed. Review the sale again.");
  if(!positive(option.incomingPockets)||!positive(option.outgoingPockets)||option.incomingPockets===option.outgoingPockets||
     !Array.isArray(observed.bottles)||observed.bottles.length!==option.incomingPockets||
     observed.bottles.some(id=>!isUuid(id)||!option.compatibleBottleIds.includes(id))) {
    throw new Error("Count only the bottles in this complete crate. Leave loose or different bottles out of this swap.");
  }
  if(!option.incomingStockKeys.length||
     ordinary.crates.some(row=>row.crateTypeId===observed.crateTypeId&&row.quantity>0)||
     ordinary.bottles.some(row=>option.incomingStockKeys.includes(row.bottleType)&&row.quantity>0)) {
    throw new Error("These empties were also counted separately. Record them only once.");
  }
  const targets=lines.filter(line=>line.productId===observed.owedProductId);
  if(targets.length!==1||lines.some(line=>Object.hasOwn(line,"completeReturnSet"))) throw new Error("Review which drink this return settles.");
  const selected=targets[0], q=selected.quantity;
  if(q.crates!==1||q.fraction!==0||q.bottles!==0||(q.eighths??0)!==0||selected.cratesTaken!==1||
     selected.returnedCrates!==0||selected.returnedBottles!==0||selected.emptyDecisions?.length) {
    throw new Error("Apply this complete return to one full crate that has not already been settled.");
  }
  return lines.map(line=>line===selected?{
    ...line,returnedCrates:1,returnedBottles:option.outgoingPockets,
    completeReturnSet:{version:observed.version,owedProductId:observed.owedProductId,offeredCatalogueId:observed.offeredCatalogueId,
      crateTypeId:observed.crateTypeId,bottles:[...observed.bottles]},
  }:line);
}
