"use client";

import { useRef,useState } from "react";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import { recordDisposablePackingRefund } from "./packing-refund-action";

type Props=Parameters<typeof recordDisposablePackingRefund>[0]&{amount:number;paid:boolean};

export function DisposablePackingRefundRow({amount,paid,...scope}:Props) {
  const [open,setOpen]=useState(false);
  const [method,setMethod]=useState<"cash"|"transfer">("cash");
  const [ref,setRef]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [phase,setPhase]=useState<"idle"|"saving"|"recorded"|"unconfirmed">("idle");
  const request=useRef<string|null>(null);
  const inFlight=useRef(false);
  const valid=confirmed&&(method==="cash"||/^[A-Z0-9][A-Z0-9._/-]{2,79}$/.test(ref.trim().toUpperCase()));
  async function record() {
    if(!valid||inFlight.current||phase==="recorded") return;
    inFlight.current=true;
    const id=request.current??=crypto.randomUUID();
    setPhase("saving");
    try { setPhase(await recordDisposablePackingRefund(scope,id,amount,method,method==="transfer"?ref:"")); }
    catch {setPhase("unconfirmed");}
    finally {inFlight.current=false;}
  }
  const locked=phase!=="idle";
  return <li className="space-y-2">
    {paid||phase==="recorded" ? <p role="status">Carry-crate refund paid: {formatSaleTicketNaira(amount)}.</p> : <>
      <p>Carry-crate refund due: {formatSaleTicketNaira(amount)}.</p>
      {!open ? <button type="button" className="depot-flow-control" onClick={()=>setOpen(true)}>Record refund paid</button>
      : <div className="space-y-2">
        <label>Refund method <select value={method} disabled={locked} onChange={event=>{
          setMethod(event.target.value==="transfer"?"transfer":"cash");setConfirmed(false);
        }}><option value="cash">Cash</option><option value="transfer">Bank transfer</option></select></label>
        {method==="transfer"&&<label className="block">Refund transfer reference
          <input value={ref} maxLength={80} disabled={locked} onChange={event=>{setRef(event.target.value);setConfirmed(false);}} />
        </label>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={locked}
          onChange={event=>setConfirmed(event.target.checked)} /> I already paid this refund</label>
        {phase==="unconfirmed"&&<p role="status">Could not confirm the refund. Check the same record before trying again.</p>}
        <button type="button" className="depot-flow-control" disabled={!valid||phase==="saving"} onClick={()=>{void record();}}>
          {phase==="unconfirmed"?"Check refund":phase==="saving"?"Checking refund…":"Confirm refund record"}
        </button>
        {!locked&&<button type="button" className="depot-flow-control" onClick={()=>{setOpen(false);setConfirmed(false);}}>Cancel</button>}
      </div>}
    </>}
  </li>;
}
