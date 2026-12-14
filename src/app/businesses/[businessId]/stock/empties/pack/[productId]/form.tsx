"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { prepareEmptySetSave, type Review, type SaveArgs, type Receipt } from "@/domain/owner-empty-set-submit";
import { submitOwnerEmptySets } from "./actions";
import { packingStorageKey, read, saved, serverSnapshot, signalPackingSave, subscribe, unavailable } from "../../packing-recovery-store";

function count(input: string) { return /^\d{1,10}$/.test(input) ? Number(input) : NaN; }

export function OwnerEmptySetForm({actor,businessId,productId,review}:{
  actor:string; businessId:string; productId:string; review:Review|null;
}) {
  const key=packingStorageKey(actor,businessId);
  const stored=useSyncExternalStore(subscribe,()=>read(key),serverSnapshot);
  const recovery=saved(stored);
  const pending=recovery?.p_business===businessId ? recovery : null;
  const [bare,setBare]=useState("");
  const [packed,setPacked]=useState("");
  const [reviewStep,setReviewStep]=useState(false);
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [message,setMessage]=useState("");
  const [reviewAgain,setReviewAgain]=useState(false);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const root=`/businesses/${businessId}/stock/empties`;
  const bareNumber=count(bare);
  const packedNumber=count(packed);
  const barOK=!!review && Number.isInteger(bareNumber) && bareNumber>0 && bareNumber<=review.typedCrates;
  const possible=barOK && review ? Math.min(9999,bareNumber,Math.floor(review.looseBottles/review.pockets)) : 0;
  const valid=Number.isInteger(packedNumber) && packedNumber>0 && packedNumber<=possible;
  function removeIfMatch(args:SaveArgs) {
    try {
      if (saved(read(key))?.p_request!==args.p_request) return false;
      window.localStorage.removeItem(key);
      signalPackingSave();
      return true;
    } catch { return false; }
  }
  async function send(args:SaveArgs,op:"save"|"check") {
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setMessage("");
    try {
      const result=await submitOwnerEmptySets(actor,args,op);
      switch(result.status) {
        case "saved": setReceipt(result.receipt); break;
        case "review_stock":
          if (removeIfMatch(args)) setReviewAgain(true);
          else setMessage("Reload to review the current stock. Don’t enter a second count.");
          break;
        case "sign_in": setMessage("Sign in to the same owner account, then check this save."); break;
        case "invalid": setMessage("This saved request couldn’t be read. Don’t enter a second count."); break;
        default: setMessage("The save isn’t confirmed. Check the same request or retry it with the same numbers.");
      }
    } catch { setMessage("The save isn’t confirmed. Check the same request or retry it with the same numbers."); }
    finally { lock.current=false; setBusy(false); }
  }
  function confirm() {
    if (!review || !valid || lock.current) return;
    try {
      if (read(key)!==null) { setMessage("There’s a pending save on this depot. Check it first."); return; }
      const args=prepareEmptySetSave(businessId,crypto.randomUUID(),review,bareNumber,packedNumber);
      if (!args) return;
      const payload=JSON.stringify(args);
      window.localStorage.setItem(key,payload);
      if (read(key)!==payload) throw Error("Could not keep recovery details");
      signalPackingSave();
      void send(args,"save");
    } catch { setMessage("Couldn’t keep the recovery details on this device. Nothing was sent."); }
  }

  if (receipt) return <section className="space-y-3" role="status">
    <p className="font-bold">{receipt.completeSetsAdded} complete sets added</p>
    <p>{receipt.looseBottlesRemaining} loose {receipt.bottleType} bottles left.</p>
    <Link href={root} className="primary min-h-11 w-full" onClick={() => { if (pending) removeIfMatch(pending); }}>Done</Link>
  </section>;

  if (stored===unavailable || (stored!==null && !pending)) {
    return <p role="alert">This device couldn’t open the saved packing details. No new packing can be recorded here yet.</p>;
  }
  if (pending) {
    if (pending.p_product!==productId) return <section className="space-y-3">
      <p>Check the previous packing save before starting another one.</p>
      <Link href={`${root}/pack/${pending.p_product}`} className="primary min-h-11 w-full">Open pending save</Link>
    </section>;
    return <section className="space-y-3">
      <p role="status">{busy ? "Checking packing save…" : "One packing save needs confirmation."}</p>
      <p>{pending.p_sets} complete sets · {pending.p_bottle}</p>
      {message && <p role="alert">{message}</p>}
      <button className="primary min-h-11 w-full" disabled={busy} onClick={()=>void send(pending,"check")}>Check save</button>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={()=>void send(pending,"save")}>Retry same save</button>
    </section>;
  }
  if (reviewAgain) return <section className="space-y-3">
    <p role="alert">Stock changed. Nothing from this save was added. Count again before packing.</p>
    <button className="primary min-h-11 w-full" onClick={()=>window.location.reload()}>Reload stock</button>
  </section>;
  if (!review) return <p>Packing isn’t available for this drink right now.</p>;
  if (review.typedCrates===0 || review.looseBottles<review.pockets) {
    return <p>There aren’t enough crates and loose bottles on record for one complete set.</p>;
  }

  return <section className="space-y-4">
    <dl className="divide-y divide-[var(--rule)] border-y border-[var(--rule)] text-sm">
      <div className="flex justify-between gap-2 py-2"><dt>{review.pockets}-pocket crates on record</dt><dd className="font-bold">{review.typedCrates}</dd></div>
      <div className="flex justify-between gap-2 py-2"><dt>Loose {review.bottleType} bottles</dt><dd className="font-bold">{review.looseBottles}</dd></div>
    </dl>
    {message && <p role="alert">{message}</p>}
    {!reviewStep ? <form className="space-y-3" onSubmit={e=>{e.preventDefault();if (possible>0) setReviewStep(true);}}>
      <label className="block font-bold" htmlFor="bare">How many crates are bare and free to use?</label>
      <input id="bare" type="text" inputMode="numeric" className="field w-full" value={bare} onChange={e=>setBare(e.target.value)} />
      <p className="text-sm text-[var(--review-muted)]">Count the crates in front of you. Leave out complete sets and crates set aside for checkout.</p>
      {bare && !barOK && <p role="alert">Enter 1 to {review.typedCrates} crates.</p>}
      {barOK && possible===0 && <p role="status">There aren’t enough loose bottles for a complete set.</p>}
      <button className="primary min-h-11 w-full" disabled={possible===0}>Review packing</button>
    </form> : <form className="space-y-3" onSubmit={e=>{e.preventDefault();confirm();}}>
      <label className="block font-bold" htmlFor="packed">How many complete sets did you pack?</label>
      <input id="packed" type="text" inputMode="numeric" value={packed} className="field w-full" onChange={e=>setPacked(e.target.value)} />
      <p>Up to {possible} complete sets.</p>
      {valid && <dl aria-label="After packing" className="divide-y divide-[var(--rule)] border-y border-[var(--rule)] text-sm">
        <div className="flex justify-between py-2"><dt>Complete sets to add</dt><dd className="font-bold">{packedNumber}</dd></div>
        <div className="flex justify-between py-2"><dt>Bare crates from your count left</dt><dd className="font-bold">{bareNumber-packedNumber}</dd></div>
        <div className="flex justify-between py-2"><dt>Loose bottles left</dt><dd className="font-bold">{review.looseBottles-packedNumber*review.pockets}</dd></div>
      </dl>}
      <button className="primary min-h-11 w-full" disabled={!valid || busy}>Save packed sets</button>
      <button type="button" className="depot-flow-control min-h-11" disabled={busy} onClick={()=>{setPacked("");setReviewStep(false);}}>Back to crate count</button>
    </form>}
  </section>;
}
