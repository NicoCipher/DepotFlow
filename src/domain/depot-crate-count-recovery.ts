import { isUuid } from "./ids.ts";

type Scope = { depotId:string; ownerId:string };
export type PendingDepotCrateCount = Scope & {
  version:1; requestId:string; crateTypeId:string;
  expectedQuantity:number; quantity:number; businessDate:string;
};
export type DepotCrateCountState =
  | { kind:"empty" }
  | { kind:"invalid" }
  | { kind:"pending"; count:PendingDepotCrateCount };

function object(value:unknown): value is Record<string,unknown> {
  return Boolean(value && typeof value==="object" && !Array.isArray(value));
}
function uuid(value:unknown): string|null {
  return typeof value==="string" && isUuid(value) ? value.toLowerCase() : null;
}
function count(value:unknown): value is number {
  return typeof value==="number" && Number.isInteger(value) && value>=0 && value<=2147483647;
}
function date(value:unknown): value is string {
  if (typeof value!=="string" || !/^[2-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const dt=new Date(value+"T00:00:00.000Z");
  return Number.isFinite(dt.valueOf()) && dt.toISOString().slice(0,10)===value;
}

export function depotCrateCountStorageKey(scope:Scope):string|null {
  const depotId=uuid(scope.depotId), ownerId=uuid(scope.ownerId);
  return depotId&&ownerId ? `depotflow:depot-crate-count:v1:${depotId}:${ownerId}` : null;
}

/** Empty means an actual missing local value. Invalid data must hold the
 * workflow for reconciliation, not silently open another write path. */
export function readPendingDepotCrateCount(raw:string|null,scope:Scope):DepotCrateCountState {
  const depotId=uuid(scope.depotId), ownerId=uuid(scope.ownerId);
  if (!depotId || !ownerId) return {kind:"invalid"};
  if (raw===null) return {kind:"empty"};
  if (raw.length>4096) return {kind:"invalid"};
  let parsed:unknown;
  try { parsed=JSON.parse(raw); } catch { return {kind:"invalid"}; }
  if (!object(parsed) || parsed.version!==1 ||
      uuid(parsed.depotId)!==depotId || uuid(parsed.ownerId)!==ownerId ||
      !count(parsed.expectedQuantity) || !count(parsed.quantity) || !date(parsed.businessDate))
    return {kind:"invalid"};
  const requestId=uuid(parsed.requestId), crateTypeId=uuid(parsed.crateTypeId);
  if (!requestId || !crateTypeId) return {kind:"invalid"};
  return {kind:"pending",count:{version:1,depotId,ownerId,requestId,crateTypeId,
    expectedQuantity:parsed.expectedQuantity,quantity:parsed.quantity,businessDate:parsed.businessDate}};
}

export type DepotCrateCountRecovery =
  | { kind:"recorded"; count:PendingDepotCrateCount }
  | { kind:"unresolved" }
  | { kind:"invalid" };

/** A lookup can prove one original dated count. A missing, off-scope or
 * malformed response is never clearance for another stock write. */
export function readDepotCrateCountRecovery(
  result:unknown, pending:PendingDepotCrateCount,
):DepotCrateCountRecovery {
  if (!object(result)) return {kind:"invalid"};
  if (result.status==="unresolved") return {kind:"unresolved"};
  if (result.status!=="recorded" ||
      uuid(result.businessId)!==pending.depotId || uuid(result.requestId)!==pending.requestId ||
      uuid(result.crateTypeId)!==pending.crateTypeId || result.previous!==pending.expectedQuantity ||
      result.quantity!==pending.quantity || result.businessDate!==pending.businessDate)
    return {kind:"invalid"};
  return {kind:"recorded",count:pending};
}

/** A close acknowledgement identifies the exact permanently closed request. */
export function isClosedDepotCrateCount(result: unknown, pending: PendingDepotCrateCount): boolean {
  return object(result) && result.status === "closed" &&
    uuid(result.businessId) === pending.depotId && uuid(result.requestId) === pending.requestId;
}
