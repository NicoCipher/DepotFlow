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

function revision(value:unknown): value is string {
  return typeof value==="string" && /^(?:0|[1-9]\d{0,18})$/.test(value) &&
    (value.length<19 || value<="9223372036854775807");
}

function stockReview(value:StockReview) {
  return typeof value.businessId==="string"&&isUuid(value.businessId)&&
    typeof value.crateTypeId==="string"&&isUuid(value.crateTypeId)&&
    count(value.ordinary)&&count(value.packing)&&
    revision(value.ordinaryRevision)&&revision(value.packingRevision);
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

type PackingCountScope = {depotId:string; ownerId:string};
type StoredPackingCount = PendingPackingCount & {version:2; ownerId:string};
type PackingPendingState =
  | {kind:"empty"|"invalid"|"ordinary"}
  | {kind:"packing"; pending:StoredPackingCount};

function normalizedUuid(value:unknown):string|null {
  return typeof value==="string" && isUuid(value) ? value.toLowerCase() : null;
}

/** Read the same owner/depot storage slot used by the ordinary count. A v1
 * record must go back to the existing ordinary decoder, never be overwritten.
 * Unknown or truncated v2 state likewise blocks opening a second request. */
export function readPendingPackingCount(raw:string|null,scope:PackingCountScope):PackingPendingState {
  const businessId=normalizedUuid(scope.depotId), ownerId=normalizedUuid(scope.ownerId);
  if(!businessId||!ownerId) return {kind:"invalid"};
  if(raw===null) return {kind:"empty"};
  if(raw.length>4096) return {kind:"invalid"};
  let value:unknown;
  try { value=JSON.parse(raw); } catch { return {kind:"invalid"}; }
  if(!value||typeof value!=="object"||Array.isArray(value)) return {kind:"invalid"};
  const row=value as Record<string,unknown>;
  if(normalizedUuid(row.ownerId)!==ownerId) return {kind:"invalid"};
  if(row.version===1 && normalizedUuid(row.depotId)===businessId) return {kind:"ordinary"};
  const requestId=normalizedUuid(row.requestId), crateTypeId=normalizedUuid(row.crateTypeId);
  if(row.version!==2||normalizedUuid(row.businessId)!==businessId||!requestId||!crateTypeId||
    typeof row.businessDate!=="string"||!validBusinessDate(row.businessDate)||
    typeof row.ordinary!=="number"||typeof row.packing!=="number"||typeof row.totalPhysical!=="number"||
    !revision(row.ordinaryRevision)||!revision(row.packingRevision)) return {kind:"invalid"};
  const pending:StoredPackingCount={version:2,businessId,ownerId,requestId,crateTypeId,
    businessDate:row.businessDate,ordinary:row.ordinary,packing:row.packing,totalPhysical:row.totalPhysical,
    ordinaryRevision:row.ordinaryRevision,packingRevision:row.packingRevision};
  return planPackingPhysicalCrateCount(pending,pending,pending.totalPhysical).status==="ready"
    ? {kind:"packing",pending}
    : {kind:"invalid"};
}
