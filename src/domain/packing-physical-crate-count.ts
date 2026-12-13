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

type PendingPackingCount = StockReview & {
  requestId:string;
  businessDate:string;
  totalPhysical:number;
};

type PackingCountRecovery =
  | {kind:"recorded"; ordinary:number; reservedPacking:number; totalPhysical:number; businessDate:string}
  | {kind:"unresolved"|"invalid"};

function validBusinessDate(value:string) {
  if(!/^[2-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value+"T00:00:00.000Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10)===value;
}

/** The UI must compare a recovery result to the locally reviewed combined
 * request, not to today's stock or to an ordinary-only receipt. A missing
 * split is not clearance to retry a save. Server authorization is required
 * before calling this domain decoder. */
export function readPackingCountRecovery(result:unknown,pending:PendingPackingCount):PackingCountRecovery {
  if(!isUuid(pending.requestId)||!validBusinessDate(pending.businessDate)) return {kind:"invalid"};
  const plan=planPackingPhysicalCrateCount(pending,pending,pending.totalPhysical);
  if(plan.status!=="ready"||!result||typeof result!=="object"||Array.isArray(result)) return {kind:"invalid"};
  const row=result as Record<string,unknown>;
  if(row.status==="unresolved") return {kind:"unresolved"};
  if(row.status!=="recorded"||row.businessId!==pending.businessId||row.requestId!==pending.requestId||
    row.crateTypeId!==pending.crateTypeId||row.businessDate!==pending.businessDate||
    row.previous!==plan.expectedOrdinary||row.quantity!==plan.nextOrdinary||
    row.totalPhysical!==plan.totalPhysical||row.reservedPacking!==pending.packing) return {kind:"invalid"};
  return {kind:"recorded",ordinary:plan.nextOrdinary,reservedPacking:pending.packing,
    totalPhysical:plan.totalPhysical,businessDate:pending.businessDate};
}
