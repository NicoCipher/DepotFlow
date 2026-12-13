import { isUuid } from "./ids.ts";

type StockReview = {
  businessId:string;
  crateTypeId:string;
  ordinary:number;
  packing:number;
  ordinaryRevision:string;
  packingRevision:string;
};

type Result =
  | {status:"ready";expectedOrdinary:number;nextOrdinary:number;totalPhysical:number}
  | {status:"invalid"|"stale"|"review_packing"};

function count(value:number) {
  return Number.isInteger(value)&&value>=0&&value<=2_147_483_647;
}

function stockReview(value:StockReview) {
  return typeof value.businessId==="string"&&isUuid(value.businessId)&&
    typeof value.crateTypeId==="string"&&isUuid(value.crateTypeId)&&
    count(value.ordinary)&&count(value.packing)&&
    typeof value.ordinaryRevision==="string"&&typeof value.packingRevision==="string"&&
    /^(?:0|[1-9]\d{0,18})$/.test(value.ordinaryRevision)&&
    /^(?:0|[1-9]\d{0,18})$/.test(value.packingRevision);
}

/** Translate a review of one physical crate type to its ordinary count.
 * Packing availability remains reserved. The writer must lock and recheck
 * both revisions and preserve the exact original result on replay.
 */
export function planPackingPhysicalCrateCount(
  reviewed:StockReview,locked:StockReview,totalPhysical:number,
):Result {
  if(!stockReview(reviewed)||!stockReview(locked)||!count(totalPhysical)) return {status:"invalid"};
  if(reviewed.businessId!==locked.businessId||reviewed.crateTypeId!==locked.crateTypeId||
    reviewed.ordinaryRevision!==locked.ordinaryRevision||reviewed.packingRevision!==locked.packingRevision||
    reviewed.ordinary!==locked.ordinary||reviewed.packing!==locked.packing) return {status:"stale"};
  if(totalPhysical<locked.packing) return {status:"review_packing"};
  return {status:"ready",expectedOrdinary:locked.ordinary,nextOrdinary:totalPhysical-locked.packing,totalPhysical};
}
