import {isUuid} from "./ids.ts";
import type {SaleCatalog, SaleDraft} from "./sale-builder.ts";
import {actualSaleEmpties, cratesTakenFor, matchSaleEmpties, type EmptiesMatchResult} from "./sale-empties.ts";

export type ObservedCompleteReturn = {
  version:number; owedProductId:string; offeredCatalogueId:string;
  crateTypeId:string; bottles:string[];
};
export type ReviewedReturnOption = {
  /** Supplied by the authenticated review, including its depot envelope. */
  businessId:string;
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
 * bottle or convert it into money. A future writer must independently verify
 * the scoped rule and physical stock in the sale transaction. */
export function sealCompleteReturnOnSale<L extends SaleSealedLine>(
  lines:readonly L[], ordinary:OrdinaryReturns, option:ReviewedReturnOption,
  observed:ObservedCompleteReturn,
):readonly (L & {completeReturnSet?:ObservedCompleteReturn})[] {
  if(!isUuid(option.businessId)||!Number.isSafeInteger(option.version)||option.version<1||option.version!==observed.version||
     !isUuid(option.owedProductId)||!isUuid(option.offeredCatalogueId)||!isUuid(option.crateTypeId)||
     option.owedProductId!==observed.owedProductId||option.offeredCatalogueId!==observed.offeredCatalogueId||
     option.crateTypeId!==observed.crateTypeId) throw new Error("The return option changed. Review the sale again.");
  if(!positive(option.incomingPockets)||!positive(option.outgoingPockets)||option.incomingPockets===option.outgoingPockets||
     !Array.isArray(observed.bottles)||observed.bottles.length!==option.incomingPockets||
     observed.bottles.some(id=>!isUuid(id)||!option.compatibleBottleIds.includes(id))) {
    throw new Error("Count only the bottles in this complete crate. Leave loose or different bottles out of this swap.");
  }
  if(!option.incomingStockKeys.length||option.incomingStockKeys.some(key=>!key.trim())||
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

/** Offline projection only. Keep the swap outside ordinary return counts. */
export function matchCheckoutReturns(
  draft:SaleDraft, catalog:SaleCatalog,
  confirmed:{businessId:string;option:ReviewedReturnOption;observed:ObservedCompleteReturn},
) {
  if(draft.emptiesV2.mode!=="actual") throw new Error("Confirm the actual empties before applying this swap.");
  const {option,observed}=confirmed;
  if(!isUuid(confirmed.businessId)||option.businessId!==confirmed.businessId)
    throw new Error("Review the return in the selected depot.");
  if(draft.emptiesV2.nothingReturned || draft.emptiesV2.confirmedAllReturned ||
     draft.issuedCrate!==undefined || draft.bareCrates!==undefined ||
     draft.optionalDepositKey!==undefined || draft.oweEmptiesKey!==undefined)
    throw new Error("Review the existing crate and deposit choices before applying a swap.");
  if(new Set(draft.lines.map(item=>item.productId)).size!==draft.lines.length)
    throw new Error("Each drink must have a single return allocation.");
  const incoming=catalog.crateTypes.filter(row=>row.id===option.crateTypeId);
  if(incoming.length!==1||incoming[0].is_legacy||incoming[0].pocket_count!==option.incomingPockets)
    throw new Error("The returned crate has changed. Review the swap again.");
  const selected=draft.lines.filter(line=>line.productId===observed.owedProductId);
  if(selected.length!==1) throw new Error("Review which drink this return settles.");
  const [line]=selected;
  const ordinaryDraft={...draft,lines:draft.lines.filter(x=>x!==line)};
  const actual=actualSaleEmpties(ordinaryDraft.lines.length?ordinaryDraft:draft,catalog);
  const sealed=sealCompleteReturnOnSale([{
    productId:line.productId,quantity:line.quantity,cratesTaken:cratesTakenFor(draft,line),
    returnedCrates:0,returnedBottles:0,
    emptyDecisions:draft.emptiesV2.decisions?.filter(decision=>decision.productId===line.productId),
  }],actual,option,observed)[0];
  const expected=matchSaleEmpties({...draft,lines:[line],emptiesV2:{
    ...draft.emptiesV2,mode:"exact",decisions:[],
  }},catalog).lines[0];
  if(expected.crateTypeId===option.crateTypeId || expected.cratesOut!==sealed.returnedCrates || expected.bottlesOut!==sealed.returnedBottles)
    throw new Error("The drink or crate size changed. Review the swap again.");
  const empty:EmptiesMatchResult={
    lines:[],decisions:[],swaps:[],unmatchedCrates:{},unmatchedBottles:{},hasShortage:false,
  };
  if(!ordinaryDraft.lines.length && (actual.crates.length || actual.bottles.length || draft.emptiesV2.decisions?.length))
    throw new Error("Record the extra empties separately from this swap.");
  const ordinary=ordinaryDraft.lines.length?matchSaleEmpties(ordinaryDraft,catalog):empty;
  const byProduct=new Map(ordinary.lines.map(row=>[row.productId,row]));
  byProduct.set(line.productId,{
    ...expected,cratesSettled:sealed.returnedCrates,bottlesSettled:sealed.returnedBottles,cratesOwed:0,bottlesOwed:0,
  });
  return {
    actual,
    match:{...ordinary,lines:draft.lines.map(x=>{
      const row=byProduct.get(x.productId);
      if(!row) throw new Error("Review the returned empties again.");
      return row;
    })},
    completeReturnSet:sealed.completeReturnSet,
  };
}
