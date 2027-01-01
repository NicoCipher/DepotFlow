"use client";

import {useEffect,useState,useTransition} from "react";
import {readPendingCount,recoverCount} from "./pending-count.ts";

type Props = {
  enabled: boolean;
  businessId: string;
  ownerId: string;
  getReceipt: (requestId: string)=>Promise<unknown>;
  onRecovered?:()=>void;
};

// Requiring an explicit route opt-in keeps existing Stock unchanged.
export function CountRecoveryPanel(props: Props) {
  return props.enabled ? <RecoveryContent key={props.ownerId+":"+props.businessId} {...props}/> : null;
}

function RecoveryContent({businessId,ownerId,getReceipt,onRecovered}:Props) {
  const [visible,setVisible]=useState<ReturnType<typeof readPendingCount>>({kind:"none"});
  const [result,setResult]=useState<Awaited<ReturnType<typeof recoverCount>>|null>(null);
  const [busy,start]=useTransition();
  useEffect(()=>{
    const refresh=()=>{
      try { setVisible(readPendingCount({businessId,ownerId},window.localStorage)); }
      catch { setVisible({kind:"held"}); }
    };
    refresh();
    window.addEventListener("storage",refresh);
    return ()=>window.removeEventListener("storage",refresh);
  },[businessId,ownerId]);
  if(result?.kind==="saved") return <section aria-label="Empty crate activity" className="space-y-2 rounded-xl border p-4">
    <h2 className="font-bold">Empty crate count saved</h2>
    <p>On {result.count.businessDate}, the count changed from {result.count.previous} to {result.count.quantity}.</p>
    <p className="text-sm">This is the original receipt, not the current stock count.</p>
    {!result.deviceCleared&&<p role="status">The device could not clear the pending check. No count was sent again.</p>}
  </section>;
  if(result?.kind==="closed")return <section aria-label="Empty crate activity" className="space-y-2 rounded-xl border p-4">
    <h2 className="font-bold">Count not saved</h2>
    <p>The original count is closed. Stock was not changed by this request.</p>
    {!result.deviceCleared&&<p role="status">The device could not clear the pending check. No new count was sent.</p>}
  </section>;
  if(visible.kind==="none") return null;
  return <section aria-label="Empty crate activity" className="space-y-2 rounded-xl border p-4">
    <h2 className="font-bold">Check a pending crate count</h2>
    {visible.kind==="held" ? <p role="alert">This device can’t reopen the pending count safely. Don’t enter it again.</p> : <>
      <p>If the count already saved, this will show the original receipt. It won’t save a new count.</p>
      <button type="button" className="secondary min-h-11" disabled={busy}
        onClick={()=>start(async()=>{
          try {
            const verified=await recoverCount({businessId,ownerId},window.localStorage,navigator.locks??null,getReceipt);
            setResult(verified);
            if((verified.kind==="saved"||verified.kind==="closed")&&verified.deviceCleared)onRecovered?.();
          }catch { setVisible({kind:"held"}); }
        })}>
        {busy?"Checking…":"Check count"}
      </button>
      {result?.kind==="uncertain"&&<p role="status">The receipt couldn’t be confirmed. Check your sign-in and try checking again, not saving again.</p>}
    </>}
  </section>;
}
