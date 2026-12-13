"use client";

import { useEffect,useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { PACKING_SERVICE_CLOSED_EVENT } from "@/domain/packing-service-pending";
import { recordPackingServiceFromBrowser } from "./packing-service-browser";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import { recordDisposablePackingReturn } from "./packing-return-action";

type Props=Parameters<typeof recordDisposablePackingReturn>[0]&{crateLabel:string;outstanding:number;mode:"registered"|"rehearsal"};

export function DisposablePackingReturnRow({crateLabel,outstanding,mode,...scope}:Props) {
  const router=useRouter();
  const [blocked,setBlocked]=useState<string|null>(null);
  const [armed,setArmed]=useState(false);
  const [phase,setPhase]=useState<"idle"|"saving"|"unconfirmed"|"recorded">("idle");
  const [result,setResult]=useState<{refundDue:number;stillOwed:number}|null>(null);
  const request=useRef<string|null>(null);
  const inFlight=useRef(false);
  useEffect(()=>{
    if(mode!=="registered") return;
    const resetClosed=(event:Event)=>{
      if(!request.current||(event as CustomEvent<unknown>).detail!==request.current) return;
      request.current=null;
      setPhase("idle");setBlocked(null);
    setArmed(false);setResult(null);
    };
    window.addEventListener(PACKING_SERVICE_CLOSED_EVENT,resetClosed);
    return ()=>window.removeEventListener(PACKING_SERVICE_CLOSED_EVENT,resetClosed);
  },[mode]);
  async function save() {
    if(inFlight.current||phase==="recorded"||(mode==="registered"&&phase==="unconfirmed")) return;
    inFlight.current=true;
    const requestId=request.current??=crypto.randomUUID();
    setBlocked(null);
    setPhase("saving");
    try {
      if (mode==="registered") {
        const value=await recordPackingServiceFromBrowser(scope,{kind:"return",requestId,crateTypeId:scope.crateTypeId,outstanding},null);
        if(request.current!==requestId) return;
        if(value==="recorded") {setPhase("recorded");router.refresh();}
        else if(value==="unknown") setPhase("unconfirmed");
        else {setPhase("idle");setBlocked(value==="already-pending" ? "Check the previous save first." : "This browser could not prepare a recoverable save. Nothing was submitted.");}
        return;
      }
      const value=await recordDisposablePackingReturn(scope,requestId,outstanding);
      if(value.status==="recorded") {setResult(value);setPhase("recorded");}
      else setPhase("unconfirmed");
    } catch {if(request.current===requestId) setPhase("unconfirmed");}
    finally {inFlight.current=false;}
  }
  return <li className="space-y-1 text-sm">
    <div className="flex justify-between gap-3"><span>{crateLabel}</span>
      <strong className="shrink-0 tabular-nums">{result?.stillOwed??(phase==="recorded" ? outstanding-1 : outstanding)} owed</strong></div>
    {phase==="recorded" ? <p role="status">Crate return recorded.{result && result.refundDue>0
      ? ` Refund due: ${formatSaleTicketNaira(result.refundDue)}. Not marked paid.` : ""}</p>
      : !armed ? <button type="button" className="depot-flow-control" onClick={()=>setArmed(true)}>Return one crate</button>
      : <div className="space-y-1">
        {phase==="unconfirmed" ? <p role="status">{mode==="registered" ? "Could not confirm the return. Use Check saved record above." : "Could not confirm the return. Check the same return before trying again."}</p>
          : <p>Record one {crateLabel} back in stock?</p>}
        {blocked&&<p role="status">{blocked}</p>}
        {(mode!=="registered"||phase!=="unconfirmed")&&<button type="button" className="depot-flow-control" disabled={phase==="saving"} onClick={()=>{void save();}}>
          {phase==="unconfirmed"?"Check return":phase==="saving"?"Checking return…":"Confirm crate return"}
        </button>}
        {phase==="idle"&&<button type="button" className="depot-flow-control" onClick={()=>setArmed(false)}>Cancel</button>}
      </div>}
  </li>;
}
