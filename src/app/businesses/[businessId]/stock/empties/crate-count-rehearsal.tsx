"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { depotCrateCountStorageKey, readPendingDepotCrateCount, type PendingDepotCrateCount } from "@/domain/depot-crate-count-recovery";
import { acknowledgeDepotCrateCount, closeReviewedDepotCrateCount } from "@/domain/depot-crate-count-session";
import { checkDepotCrateCountReceipt, submitReviewedDepotCrateCount } from "@/domain/depot-crate-count-submit";
import { acknowledgePackingCount, readPendingPackingCount, resolveReviewedPackingCount,
  submitReviewedPackingCount, type StoredPackingCount, type CountIntent, type PackingWrite,
  type readPackingCountReview } from "@/domain/packing-physical-crate-count";
import { rehearseCheckCrateCount, rehearseCloseCrateCount, rehearseSaveCrateCount,
  rehearseCheckPackingCount, rehearseClosePackingCount, rehearseSavePackingCount } from "./rehearsal-actions";

type Props = { depotId:string; ownerId:string; crateTypeId:string; crateName:string; quantity:number;
  businessDate:string; packingReview:ReturnType<typeof readPackingCountReview> };
type Pending = PendingDepotCrateCount | StoredPackingCount;
type State = {kind:"empty"|"invalid"} | {kind:"pending"; count:Pending};
type Confirmation = { kind:"recorded"|"closed"; receipt:unknown; count:Pending };

const physical = (item:Pending) => item.version===2 ? item.totalPhysical : item.quantity;

function readLocal(key:string,scope:{depotId:string;ownerId:string}):State {
  try {
    const raw=localStorage.getItem(key);
    const typed=readPendingPackingCount(raw,scope);
    if(typed.kind==="packing") return {kind:"pending",count:typed.pending};
    if(typed.kind==="ordinary") return readPendingDepotCrateCount(raw,scope);
    return {kind:typed.kind};
  } catch { return {kind:"invalid"}; }
}

export function CrateCountRehearsal({depotId,ownerId,crateTypeId,crateName,quantity,businessDate,packingReview}:Props) {
  const router=useRouter();
  const [state,setState]=useState<State|null>(null);
  const [proposed,setProposed]=useState("");
  const [review,setReview]=useState<Pending|null>(null);
  const [confirmation,setConfirmation]=useState<Confirmation|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const scope={depotId,ownerId};
  const key=depotCrateCountStorageKey(scope);
  const current=packingReview ? packingReview.ordinary+packingReview.packing : quantity;

  useEffect(()=>{
    if(!key) return;
    const update=()=>setState(readLocal(key,{depotId,ownerId}));
    const onStorage=(event:StorageEvent)=>{
      if(event.key===key||event.key===null) { setReview(null); update(); }
    };
    const frame=requestAnimationFrame(update);
    window.addEventListener("storage",onStorage);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener("storage",onStorage);};
  },[key,depotId,ownerId]);

  function refreshLocal() { if(key) setState(readLocal(key,scope)); }

  async function lookup(args:{p_business_id:string;p_request_id:string}) {
    const response=await rehearseCheckCrateCount(args.p_business_id,ownerId,args.p_request_id);
    return response.ok ? response.data : null;
  }
  async function lookupPacking(args:CountIntent) {
    const response=await rehearseCheckPackingCount(ownerId,args);
    return response.ok ? response.data : null;
  }
  async function closePacking(args:CountIntent) {
    const response=await rehearseClosePackingCount(ownerId,args);
    return response.ok ? response.data : null;
  }
  async function writePacking(args:PackingWrite) {
    const response=await rehearseSavePackingCount(ownerId,args);
    if(!response.ok) throw new Error("Save not confirmed");
    return response.data;
  }
  async function save(count:Pending) {
    setBusy(true); setMessage("");
    try {
      const result=count.version===2
        ? await submitReviewedPackingCount(localStorage,navigator.locks,scope,count,{write:writePacking,lookup:lookupPacking})
        : await submitReviewedDepotCrateCount(localStorage,navigator.locks,scope,count,{
          write:async()=>{
            const response=await rehearseSaveCrateCount(count);
            if(!response.ok) throw new Error("Save not confirmed");
            return response.data;
          },lookup,
        });
      if(result.kind==="recorded") setConfirmation({kind:result.kind,receipt:result.receipt,count});
      else if(result.kind==="blocked") setMessage("Couldn’t prepare a safe save.");
      else setMessage("Check the pending count before recording another.");
    } catch { setMessage("Couldn’t confirm the count."); }
    finally { setReview(null); refreshLocal(); setBusy(false); }
  }
  async function resolve(count:Pending,close:boolean) {
    setBusy(true);setMessage("");
    try {
      const result=count.version===2
        ? await resolveReviewedPackingCount(localStorage,navigator.locks,scope,count,
          close?"close":"check",close?closePacking:lookupPacking)
        : close
          ? await closeReviewedDepotCrateCount(localStorage,navigator.locks,scope,count,async args=>{
            const response=await rehearseCloseCrateCount(args.p_business_id,ownerId,args.p_request_id);
            return response.ok ? response.data : null;
          })
          : await checkDepotCrateCountReceipt(lookup,count);
      if(result.kind==="recorded"||result.kind==="closed") setConfirmation({kind:result.kind,receipt:result.receipt,count});
      else setMessage("Still waiting for confirmation. No new count was sent.");
    } catch { setMessage("Couldn’t confirm the count."); }
    finally { refreshLocal();setBusy(false); }
  }
  async function acknowledge({count,receipt}:Confirmation) {
    setBusy(true);
    try {
      const cleared=count.version===2
        ? await acknowledgePackingCount(localStorage,navigator.locks,scope,count,receipt)
        : await acknowledgeDepotCrateCount(localStorage,navigator.locks,scope,count,receipt);
      if(cleared) { setConfirmation(null);setProposed("");setMessage("");router.refresh(); }
      else setMessage("Couldn’t clear this pending count. Refresh and check again.");
    } finally {refreshLocal();setBusy(false);}
  }

  const parsed=/^\d{1,10}$/.test(proposed)?Number(proposed):NaN;
  const valid=Number.isInteger(parsed)&&parsed<=2147483647;
  const underReserved=Boolean(packingReview&&valid&&parsed<packingReview.packing);
  const pending=state?.kind==="pending"?state.count:null;
  function startReview() {
    if(!valid||underReserved||state?.kind!=="empty") return;
    const requestId=crypto.randomUUID();
    setReview(packingReview
      ? {...packingReview,version:2,ownerId,requestId,totalPhysical:parsed}
      : {version:1,depotId,ownerId,crateTypeId,expectedQuantity:quantity,quantity:parsed,requestId,businessDate});
  }
  return <section className="mx-auto w-full max-w-md space-y-4 pb-8">
    <h1 className="text-2xl font-extrabold">Count empty crates</h1>
    <p>{crateName} · Current count: {current}</p>
    {packingReview && <details><summary className="depot-flow-control min-h-11">Count details</summary>
      <p>{packingReview.ordinary} in stock · {packingReview.packing} set aside for packing</p>
    </details>}
    {state===null && <p role="status">Checking for a pending count…</p>}
    {state?.kind==="invalid" && <p role="alert">Pending count unavailable. No new count was sent.</p>}
    {state?.kind==="empty" && !review && !confirmation && <>
      <label className="block">Crates counted <input inputMode="numeric" value={proposed} onChange={e=>setProposed(e.target.value)}
        className="block w-full rounded-lg border border-[var(--rule)] p-2" /></label>
      {underReserved && <p role="status">Count includes the crates set aside for packing.</p>}
      <button className="depot-flow-control min-h-11" disabled={!valid||underReserved||busy} onClick={startReview}>Review count</button>
    </>}
    {review && state?.kind==="empty" && !confirmation && <div className="space-y-2">
      <p>Review: {current} → {physical(review)} crates · {review.businessDate}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>void save(review)}>Save count</button>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>setReview(null)}>Edit count</button>
    </div>}
    {pending && !confirmation && <div className="space-y-2">
      <p>Pending count: {physical(pending)} crates · {pending.businessDate}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>void resolve(pending,false)}>Check count</button>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>void resolve(pending,true)}>Cancel pending count</button>
    </div>}
    {confirmation && <div className="space-y-2">
      <p role="status">{confirmation.kind==="recorded"
        ? `Count saved: ${physical(confirmation.count)} crates · ${confirmation.count.businessDate}`
        : "Pending count cancelled. Stock was not changed."}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>void acknowledge(confirmation)}>Done</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
