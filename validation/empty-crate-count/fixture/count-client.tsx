"use client";
import {useEffect,useState,useTransition} from "react";
import {fixtureCrate,fixtureDepot} from "./fixture-scope";
import {readPendingCount,reconcileRejectedCount,stageCount} from "../pending-count.ts";
import {CountRecoveryPanel} from "../count-recovery-panel.tsx";
import {readFixtureCount,submitFixtureCount} from "./actions";
export function CountClient({ownerId,businessDate,previous}:{ownerId:string;businessDate:string;previous:number|null}) {
  const [renderKey,setRenderKey]=useState(0);
  const [message,setMessage]=useState("");
  const [quantity,setQuantity]=useState("");
  const [review,setReview]=useState<number|null>(null);
  const [busy,start]=useTransition();
  const [pending,setPending]=useState<ReturnType<typeof readPendingCount>|null>(null);
  const [needsRefresh,setNeedsRefresh]=useState(false);
  const parsed=/^\d{1,10}$/.test(quantity)&&Number(quantity)<=2147483647?Number(quantity):null;
  const scope={ownerId,businessId:fixtureDepot};
  useEffect(()=>{
    const refresh=()=>setPending(readPendingCount({ownerId,businessId:fixtureDepot},window.localStorage));
    refresh();window.addEventListener("storage",refresh);
    return ()=>window.removeEventListener("storage",refresh);
  },[ownerId]);
  const requireRefresh=()=>{
    setPending(readPendingCount(scope,window.localStorage));setNeedsRefresh(true);
  };
  return <section className="mx-auto max-w-xl space-y-4">
    <h1 className="font-bold">Disposable crate count</h1>
    <p>Recorded count: {previous===null?"Not counted yet":previous}</p>
    {pending?.kind==="none"&&!needsRefresh&&<section className="space-y-2">
    <label htmlFor="fixture-count">Crates counted</label>
    <input id="fixture-count" inputMode="numeric" value={quantity} disabled={busy||review!==null} onChange={event=>setQuantity(event.target.value)}/>
    {review===null?<button type="button" className="primary min-h-11" disabled={busy||parsed===null}
      onClick={()=>setReview(parsed)}>Review count</button>
      : <section aria-label="Review count" className="space-y-2">
        <p>{previous===null?"First count":`Change ${previous}`} to {review} crates.</p>
        <button type="button" className="secondary min-h-11" disabled={busy} onClick={()=>setReview(null)}>Edit count</button>
        <button type="button" className="primary min-h-11" disabled={busy}
          onClick={()=>start(async()=>{
            const requestId=crypto.randomUUID(),count={
              requestId,crateTypeId:fixtureCrate,businessDate,previous:previous??0,quantity:review,
            };
            if(!await stageCount(scope,window.localStorage,navigator.locks??null,count)){
              setMessage("There is already a pending count or this device cannot save its request.");
              return;
            }
            setReview(null);setPending(readPendingCount(scope,window.localStorage));setRenderKey(n=>n+1);
            try{
              const result=await submitFixtureCount(ownerId,requestId,businessDate,count.previous,count.quantity);
              if(result.status==="stale"){
                const confirmed=await reconcileRejectedCount(scope,window.localStorage,navigator.locks??null,count,
                  async()=>result.receipt);
                if(confirmed.kind==="closed"&&confirmed.deviceCleared){
                  setMessage("Stock changed. This count was not saved. Refresh and count again.");
                  setQuantity("");requireRefresh();setRenderKey(n=>n+1);return;
                }
              }
            }catch{/* Do not repeat a request after a lost response. */}
            setMessage("Check the original count before entering another count.");
          })}>Save count</button>
      </section>}
    </section>}
    <p role="status">{message}</p>
    <CountRecoveryPanel key={renderKey} enabled businessId={fixtureDepot} ownerId={ownerId}
      getReceipt={id=>readFixtureCount(ownerId,id)} onRecovered={requireRefresh}/>
    {pending?.kind==="none"&&needsRefresh&&<button type="button" className="secondary min-h-11" disabled={busy}
      onClick={()=>{if(readPendingCount(scope,window.localStorage).kind==="none")window.location.reload();}}>Refresh recorded stock</button>}
  </section>;
}
