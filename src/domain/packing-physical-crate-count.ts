import { isUuid } from "./ids.ts";
import { withBoundedSaleDraftLock } from "./sale-draft-lock.ts";

export type StockReview = {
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
export type StoredPackingCount = PendingPackingCount & {version:2; ownerId:string};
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

type CountStorage = Pick<Storage,"getItem"|"setItem"|"removeItem">;
type CountLocks = Pick<LockManager,"request">;

function recoverySlot(scope:PackingCountScope):string|null {
  const depotId=normalizedUuid(scope.depotId),ownerId=normalizedUuid(scope.ownerId);
  // Same key and Web Lock as #403, not a new slot for the v2 format.
  return depotId&&ownerId ? `depotflow:depot-crate-count:v1:${depotId}:${ownerId}` : null;
}

function samePending(a:StoredPackingCount,b:StoredPackingCount) {
  // Both objects were rebuilt by readPendingPackingCount in a fixed order.
  return JSON.stringify(a)===JSON.stringify(b);
}

export async function reservePackingCount(
  storage:CountStorage,locks:CountLocks|undefined,scope:PackingCountScope,proposal:StoredPackingCount,
):Promise<{kind:"reserved";pending:StoredPackingCount}|{kind:"held"|"blocked"}> {
  const key=recoverySlot(scope), next=readPendingPackingCount(JSON.stringify(proposal),scope);
  if(!key||!locks||next.kind!=="packing") return {kind:"blocked"};
  let outcome:{kind:"reserved";pending:StoredPackingCount}|{kind:"held"|"blocked"}={kind:"blocked"};
  try {
    await withBoundedSaleDraftLock(locks,key,()=>{
      const previous=readPendingPackingCount(storage.getItem(key),scope);
      if(previous.kind==="packing"||previous.kind==="ordinary") {
        outcome={kind:"held"};
      } else if(previous.kind==="empty") {
        storage.setItem(key,JSON.stringify(next.pending));
        const persisted=readPendingPackingCount(storage.getItem(key),scope);
        if(persisted.kind==="packing"&&samePending(persisted.pending,next.pending))
          outcome={kind:"reserved",pending:persisted.pending};
      }
    });
  } catch {
    return {kind:"blocked"};
  }
  return outcome;
}

/** Only after the owner acknowledges the displayed immutable result. Closing
 * the drawer, losing a response or performing a lookup can't clear a marker. */
export async function acknowledgePackingCount(
  storage:CountStorage,locks:CountLocks|undefined,scope:PackingCountScope,
  reviewed:StoredPackingCount,receipt:unknown,
):Promise<boolean> {
  const key=recoverySlot(scope), prior=readPendingPackingCount(JSON.stringify(reviewed),scope);
  if(!key||!locks||prior.kind!=="packing") return false;
  let cleared=false;
  try {
    await withBoundedSaleDraftLock(locks,key,()=>{
      const current=readPendingPackingCount(storage.getItem(key),scope);
      if(current.kind!=="packing"||!samePending(current.pending,prior.pending)) return;
      if(!isClosedPackingCount(receipt,current.pending)&&readPackingCountRecovery(receipt,current.pending).kind!=="recorded") return;
      storage.removeItem(key);
      cleared=storage.getItem(key)===null;
    });
  } catch {
    return false;
  }
  return cleared;
}

export type CountIntent = {p_depot:string; p_request:string};
export type PackingWrite = CountIntent & {
  p_type:string; p_date:string; p_total:number; p_ordinary:number;
  p_ordinary_revision:string; p_packing:number; p_packing_revision:string;
};
type PackingCountActions = {
  write:(args:PackingWrite)=>Promise<unknown>;
  lookup:(args:CountIntent)=>Promise<unknown>;
  close:(args:CountIntent)=>Promise<unknown>;
};
type PackingConfirmation = {kind:"recorded"|"closed"; receipt:unknown};
type PackingResolution = PackingConfirmation | {kind:"awaiting_receipt"|"blocked"};
type PackingSubmission = PackingResolution | {kind:"held"};

function packingCountIntent(count:StoredPackingCount):CountIntent {
  return {p_depot:count.businessId,p_request:count.requestId};
}

function isClosedPackingCount(receipt:unknown,pending:StoredPackingCount) {
  if(!receipt||typeof receipt!=="object"||Array.isArray(receipt)) return false;
  const row=receipt as Record<string,unknown>;
  return row.status==="closed"&&row.businessId===pending.businessId&&row.requestId===pending.requestId;
}

/** One explicit save, only after a fresh shared reservation. Never retry a
 * write or close automatically. Only the dated receipt resolves a save. */
export async function submitReviewedPackingCount(
  storage:CountStorage,locks:CountLocks|undefined,scope:PackingCountScope,
  proposal:StoredPackingCount,actions:Pick<PackingCountActions,"write"|"lookup">,
):Promise<PackingSubmission> {
  const reserved=await reservePackingCount(storage,locks,scope,proposal);
  if(reserved.kind!=="reserved") return reserved;
  const pending=reserved.pending;
  try {
    await actions.write({...packingCountIntent(pending),p_type:pending.crateTypeId,
      p_date:pending.businessDate,p_total:pending.totalPhysical,p_ordinary:pending.ordinary,
      p_ordinary_revision:pending.ordinaryRevision,p_packing:pending.packing,
      p_packing_revision:pending.packingRevision});
  } catch {
    return {kind:"awaiting_receipt"};
  }
  return resolveReviewedPackingCount(storage,locks,scope,pending,"check",actions.lookup);
}

/** Match the exact local pending record first. The caller chooses "close"
 * only after an explicit cancel. The server arbitrates close vs save;
 * changing tabs or losing either reply never clears the reservation. */
export async function resolveReviewedPackingCount(
  storage:CountStorage,locks:CountLocks|undefined,scope:PackingCountScope,
  reviewed:StoredPackingCount,mode:"check"|"close",request:PackingCountActions["lookup"|"close"],
):Promise<PackingResolution> {
  const key=recoverySlot(scope), prior=readPendingPackingCount(JSON.stringify(reviewed),scope);
  if(!key||!locks||prior.kind!=="packing") return {kind:"blocked"};
  let matches=false;
  try {
    await withBoundedSaleDraftLock(locks,key,()=>{
      const current=readPendingPackingCount(storage.getItem(key),scope);
      matches=current.kind==="packing"&&samePending(current.pending,prior.pending);
    });
  } catch {
    return {kind:"blocked"};
  }
  if(!matches) return {kind:"blocked"};
  try {
    const receipt=await request(packingCountIntent(prior.pending));
    if(readPackingCountRecovery(receipt,prior.pending).kind==="recorded") return {kind:"recorded",receipt};
    if(mode==="close"&&isClosedPackingCount(receipt,prior.pending)) return {kind:"closed",receipt};
  } catch {
    // A lost or ambiguous reply is not proof that nothing happened.
  }
  return {kind:"awaiting_receipt"};
}

export function readPackingCountReview(value:unknown,businessId:string,crateTypeId:string) {
  if(!value||typeof value!=="object"||Array.isArray(value)) return null;
  const row=value as Record<string,unknown>;
  if(row.businessId!==businessId||row.crateTypeId!==crateTypeId||
    typeof row.ordinary!=="number"||!count(row.ordinary)||typeof row.packing!=="number"||!count(row.packing)||
    !count(row.ordinary+row.packing)||!revision(row.ordinaryRevision)||!revision(row.packingRevision)||
    typeof row.businessDate!=="string"||!validBusinessDate(row.businessDate)) return null;
  return {businessId,crateTypeId,ordinary:row.ordinary,packing:row.packing,
    ordinaryRevision:row.ordinaryRevision,packingRevision:row.packingRevision,businessDate:row.businessDate};
}

/** Registered preview must include the name from the same authorized snapshot. */
export function readRegisteredPackingCountPreview(value:unknown,businessId:string,crateTypeId:string) {
  if (!isUuid(businessId)||!isUuid(crateTypeId)) return null;
  const preview=readPackingCountReview(value,businessId,crateTypeId);
  if (!preview) return null;
  const name=(value as Record<string,unknown>).crateName;
  return typeof name==="string"&&name.trim()&&name.length<=150
    ? {...preview,crateName:name.trim()}
    : null;
}
