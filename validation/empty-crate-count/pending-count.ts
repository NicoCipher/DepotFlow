/** Unwired candidate for a depot-scoped empty crate count. */
import { isUuid } from "../../src/domain/ids.ts";
import { withBoundedSaleDraftLock } from "../../src/domain/sale-draft-lock.ts";

type Scope = { ownerId: string; businessId: string };
type Count = {
  requestId: string; crateTypeId: string; businessDate: string;
  previous: number; quantity: number;
};
type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
type Locks = Pick<LockManager,"request">;
type Pending = { kind: "none" } | { kind: "held" } | { kind: "pending"; count: Count };
type Recovery = { kind: "none" | "held" | "uncertain" } |
  { kind: "saved"; count: Count; deviceCleared: boolean } |
  { kind: "closed"; deviceCleared: boolean };

function validBusinessDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^[2-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function isCount(x: unknown): x is Count {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const c=x as Record<string,unknown>;
  const number=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
  return typeof c.requestId==="string"&&isUuid(c.requestId)&&typeof c.crateTypeId==="string"&&isUuid(c.crateTypeId)&&
    validBusinessDate(c.businessDate)&&
    number(c.previous)&&number(c.quantity);
}

function key(s: Scope): string {
  if(!isUuid(s.businessId)||!isUuid(s.ownerId)) throw new Error("Sign in and choose the depot again.");
  return `depotflow:pending-empty-crate-count:v1:${s.ownerId.toLowerCase()}:${s.businessId.toLowerCase()}`;
}

export function readPendingCount(s: Scope, storage: Storage): Pending {
  try {
    const id=key(s);
    const raw=storage.getItem(id);
    if(raw===null) return {kind:"none"};
    const x=JSON.parse(raw);
    if(!x||x.key!==id||!isCount(x.count)) return {kind:"held"};
    return {kind:"pending",count:x.count};
  }catch{return {kind:"held"};}
}

/** Return permission to post only after the exact request is stored. When
 * a tab or browser cannot lock or persist the request, no call is allowed. */
export async function stageCount(s: Scope, storage: Storage, locks: Locks | null, count: Count) {
  if(!locks||!isCount(count)) return false;
  try{
    const id=key(s);
    let staged=false;
    await withBoundedSaleDraftLock(locks,id,()=>{
      if(readPendingCount(s,storage).kind!=="none") return;
      const raw=JSON.stringify({key:id,count});
      storage.setItem(id,raw);
      staged=storage.getItem(id)===raw;
    });
    return staged;
  }catch{return false;}
}

function sameCount(a:Count,b:Count) {
  return a.requestId===b.requestId&&a.crateTypeId===b.crateTypeId&&a.businessDate===b.businessDate&&
    a.previous===b.previous&&a.quantity===b.quantity;
}

async function clearExactPending(s:Scope, storage:Storage, locks:Locks|null, count:Count) {
  let deviceCleared=false;
  try{
    if(locks) await withBoundedSaleDraftLock(locks,key(s),()=>{
      const current=readPendingCount(s,storage);
      if(current.kind!=="pending"||!sameCount(current.count,count)) return;
      storage.removeItem(key(s));
      deviceCleared=storage.getItem(key(s))===null;
    });
  }catch{/* Keep the original pending count if device cleanup fails. */}
  return deviceCleared;
}

/** Only a positively acknowledged, exact database fence may release a known
 * stale request. This is never invoked on a lost reply or a receipt read
 * that merely returned unknown. If save won the race, recover its receipt. */
export async function reconcileRejectedCount(s:Scope, storage:Storage, locks:Locks|null,
  expected:Count, close:(requestId:string)=>Promise<unknown>):
  Promise<Recovery> {
  const pending=readPendingCount(s,storage);
  if(pending.kind!=="pending") return {kind:pending.kind};
  if(!sameCount(pending.count,expected)) return {kind:"uncertain"};
  try{
    const response=await close(expected.requestId);
    if(!response||typeof response!=="object"||Array.isArray(response)) return {kind:"uncertain"};
    const result=response as Record<string,unknown>;
    if(result.businessId!==s.businessId.toLowerCase() || result.requestId!==expected.requestId.toLowerCase())
      return {kind:"uncertain"};
    if(result.status==="closed")
      return {kind:"closed",deviceCleared:await clearExactPending(s,storage,locks,expected)};
    if(result.status==="recorded"&&isCount(result)&&sameCount(expected,result))
      return {kind:"saved",count:expected,deviceCleared:await clearExactPending(s,storage,locks,expected)};
    return {kind:"uncertain"};
  }catch{return {kind:"uncertain"};}
}

/** The callback is a receipt read by exact request ID, never a writer.
 * An unknown or mismatched receipt cannot authorize removing or retrying it. */
export async function recoverCount(s: Scope, storage: Storage, locks: Locks | null,
  readReceipt: (requestId:string)=>Promise<unknown>):Promise<Recovery> {
  const pending=readPendingCount(s,storage);
  if(pending.kind!=="pending") return {kind:pending.kind};
  try{
    const result=await readReceipt(pending.count.requestId);
    if(result&&typeof result==="object"&&!Array.isArray(result)){
      const response=result as Record<string,unknown>;
      if(response.status==="closed"&&response.businessId===s.businessId.toLowerCase()&&
        response.requestId===pending.count.requestId.toLowerCase())
        return {kind:"closed",deviceCleared:await clearExactPending(s,storage,locks,pending.count)};
    }
    if(!isCount(result)||(result as {status?:string}).status!=="saved"||!sameCount(pending.count,result))
      return {kind:"uncertain"};
    const deviceCleared=await clearExactPending(s,storage,locks,pending.count);
    return {kind:"saved",count:pending.count,deviceCleared};
  }catch{return {kind:"uncertain"};}
}
