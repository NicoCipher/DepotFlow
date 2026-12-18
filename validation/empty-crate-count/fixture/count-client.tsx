"use client";
import {useState,useTransition} from "react";
import {fixtureCrate,fixtureDepot} from "./fixture-scope";
import {stageCount} from "../pending-count.ts";
import {CountRecoveryPanel} from "../count-recovery-panel.tsx";
import {readFixtureCount,submitFixtureCount} from "./actions";
export function CountClient({ownerId,businessDate}:{ownerId:string;businessDate:string}) {
  const [renderKey,setRenderKey]=useState(0);
  const [message,setMessage]=useState("");
  const [busy,start]=useTransition();
  return <section className="mx-auto max-w-xl space-y-4">
    <h1 className="font-bold">Disposable crate count</h1>
    <button type="button" className="primary min-h-11" disabled={busy}
      onClick={()=>start(async()=>{
        const requestId=crypto.randomUUID();
        const scope={ownerId,businessId:fixtureDepot};
        if(!await stageCount(scope,window.localStorage,navigator.locks??null,{
          requestId,crateTypeId:fixtureCrate,businessDate,previous:0,quantity:3,
        })){
          setMessage("There is already a pending count or this device cannot save its request.");
          return;
        }
        setRenderKey(n=>n+1);
        try{await submitFixtureCount(ownerId,requestId,businessDate);}
        catch { /* Do not retry after a missing acknowledgement. */ }
        setMessage("Check the original count before entering another count.");
      })}>Submit test count</button>
    <p role="status">{message}</p>
    <CountRecoveryPanel key={renderKey} enabled businessId={fixtureDepot} ownerId={ownerId}
      getReceipt={id=>readFixtureCount(ownerId,id)}/>
  </section>;
}
