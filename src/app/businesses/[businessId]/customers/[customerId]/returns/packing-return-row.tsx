"use client";

import { useRef,useState } from "react";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import { recordDisposablePackingReturn } from "./packing-return-action";

type Props=Parameters<typeof recordDisposablePackingReturn>[0]&{crateLabel:string;outstanding:number};

export function DisposablePackingReturnRow({crateLabel,outstanding,...scope}:Props) {
  const [armed,setArmed]=useState(false);
  const [phase,setPhase]=useState<"idle"|"saving"|"unconfirmed"|"recorded">("idle");
  const [result,setResult]=useState<{refundDue:number;stillOwed:number}|null>(null);
  const request=useRef<string|null>(null);
  const inFlight=useRef(false);
  async function save() {
    if(inFlight.current||phase==="recorded") return;
    inFlight.current=true;
    const requestId=request.current??=crypto.randomUUID();
    setPhase("saving");
    try {
      const value=await recordDisposablePackingReturn(scope,requestId,outstanding);
      if(value.status==="recorded") {setResult(value);setPhase("recorded");}
      else setPhase("unconfirmed");
    } catch {setPhase("unconfirmed");}
    finally {inFlight.current=false;}
  }
  return <li className="space-y-1 text-sm">
    <div className="flex justify-between gap-3"><span>{crateLabel}</span>
      <strong className="shrink-0 tabular-nums">{result?.stillOwed??outstanding} owed</strong></div>
    {phase==="recorded"&&result ? <p role="status">Crate return recorded.{result.refundDue>0
      ? ` Refund due: ${formatSaleTicketNaira(result.refundDue)}. Not marked paid.` : ""}</p>
      : !armed ? <button type="button" className="depot-flow-control" onClick={()=>setArmed(true)}>Return one crate</button>
      : <div className="space-y-1">
        {phase==="unconfirmed" ? <p role="status">Could not confirm the return. Check the same return before trying again.</p>
          : <p>Record one {crateLabel} back in stock?</p>}
        <button type="button" className="depot-flow-control" disabled={phase==="saving"} onClick={()=>{void save();}}>
          {phase==="unconfirmed"?"Check return":phase==="saving"?"Checking return…":"Confirm crate return"}
        </button>
        {phase==="idle"&&<button type="button" className="depot-flow-control" onClick={()=>setArmed(false)}>Cancel</button>}
      </div>}
  </li>;
}
