"use client";

import { useId,useEffect,useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { PACKING_SERVICE_CLOSED_EVENT } from "@/domain/packing-service-pending";
import { recordPackingServiceFromBrowser } from "./packing-service-browser";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import { recordDisposablePackingRefund } from "./packing-refund-action";

type Props=Parameters<typeof recordDisposablePackingRefund>[0]&{amount:number;paid:boolean;mode:"registered"|"rehearsal"};

export function DisposablePackingRefundRow({amount,paid,mode,...scope}:Props) {
  const router=useRouter();
  const [blocked,setBlocked]=useState<string|null>(null);
  const methodId=useId();
  const referenceId=useId();
  const [open,setOpen]=useState(false);
  const [method,setMethod]=useState<"cash"|"transfer">("cash");
  const [ref,setRef]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [phase,setPhase]=useState<"idle"|"saving"|"recorded"|"unconfirmed">("idle");
  const request=useRef<string|null>(null);
  const inFlight=useRef(false);
  useEffect(()=>{
    if(mode!=="registered") return;
    const resetClosed=(event:Event)=>{
      if(!request.current||(event as CustomEvent<unknown>).detail!==request.current) return;
      request.current=null;
      setPhase("idle");setBlocked(null);
    setOpen(false);setConfirmed(false);setRef("");
    };
    window.addEventListener(PACKING_SERVICE_CLOSED_EVENT,resetClosed);
    return ()=>window.removeEventListener(PACKING_SERVICE_CLOSED_EVENT,resetClosed);
  },[mode]);
  const valid=confirmed&&(method==="cash"||/^[A-Z0-9][A-Z0-9._/-]{2,79}$/.test(ref.trim().toUpperCase()));
  async function record() {
    if(!valid||inFlight.current||phase==="recorded"||(mode==="registered"&&phase==="unconfirmed")) return;
    inFlight.current=true;
    const id=request.current??=crypto.randomUUID();
    setBlocked(null);
    setPhase("saving");
    try {
      if(mode==="registered") {
        const value=await recordPackingServiceFromBrowser(scope,{kind:"refund",requestId:id,returnId:scope.returnId,amount,method},method==="transfer"?ref:null);
        if(request.current!==id) return;
        if(value==="recorded") {setRef("");setPhase("recorded");router.refresh();}
        else if(value==="unknown") {setRef("");setPhase("unconfirmed");}
        else {setPhase("idle");setBlocked(value==="already-pending" ? "Check the previous save first." : "This browser could not prepare a recoverable save. Nothing was submitted.");}
      } else setPhase(await recordDisposablePackingRefund(scope,id,amount,method,method==="transfer"?ref:""));
    }
    catch {if(request.current===id) setPhase("unconfirmed");}
    finally {inFlight.current=false;}
  }
  const locked=phase!=="idle";
  return <li className="space-y-2">
    {paid||phase==="recorded" ? <p role="status">Carry-crate refund paid: {formatSaleTicketNaira(amount)}.</p> : <>
      <p>Carry-crate refund due: {formatSaleTicketNaira(amount)}.</p>
      {!open ? <button type="button" className="depot-flow-control" onClick={()=>setOpen(true)}>Record refund paid</button>
      : <div className="space-y-2">
        <label htmlFor={methodId}>Refund method</label>
        <select id={methodId} value={method} disabled={locked} onChange={event=>{
          setMethod(event.target.value==="transfer"?"transfer":"cash");setConfirmed(false);
        }}><option value="cash">Cash</option><option value="transfer">Bank transfer</option></select>
        {method==="transfer"&&<div>
          <label className="block" htmlFor={referenceId}>Refund transfer reference</label>
          <input id={referenceId} value={ref} maxLength={80} disabled={locked} onChange={event=>{setRef(event.target.value);setConfirmed(false);}} />
        </div>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={locked}
          onChange={event=>setConfirmed(event.target.checked)} /> I already paid this refund</label>
        {phase==="unconfirmed"&&<p role="status">{mode==="registered" ? "Could not confirm the refund. Use Check saved record above." : "Could not confirm the refund. Check the same record before trying again."}</p>}
        {blocked&&<p role="status">{blocked}</p>}
        {(mode!=="registered"||phase!=="unconfirmed")&&<button type="button" className="depot-flow-control" disabled={!valid||phase==="saving"} onClick={()=>{void record();}}>
          {phase==="unconfirmed"?"Check refund":phase==="saving"?"Checking refund…":"Confirm refund record"}
        </button>}
        {!locked&&<button type="button" className="depot-flow-control" onClick={()=>{setOpen(false);setConfirmed(false);}}>Cancel</button>}
      </div>}
    </>}
  </li>;
}
