"use client";

import {useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {CustomerIcon} from "./customer-icon";
import type {RefundDue} from "@/domain/customer-refunds-due";
import {recordCustomerRefundPaid, type RefundPayment, type RefundResult} from "@/lib/depot/record-customer-refund-paid";

const naira = (amount:number) => `₦${amount.toLocaleString("en-NG")}`;
const returned = new Intl.DateTimeFormat("en-NG",{
  day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Africa/Lagos",
});

export function CustomerRefunds({refunds,businessId,customerId,actorId}: {
  refunds:RefundDue[];businessId:string;customerId:string;actorId:string;
}) {
  const router=useRouter();
  const [selection,setSelection]=useState<RefundDue|null>(null);
  const [method,setMethod]=useState<RefundPayment["method"]|"">("");
  const [reference,setReference]=useState("");
  const [pending,setPending]=useState<RefundPayment|null>(null);
  const [result,setResult]=useState<RefundResult|null>(null);
  const [done,setDone]=useState<string[]>([]);
  const [sending,setSending]=useState(false);
  const busy=useRef(false);
  const due=refunds.filter(x=>!done.includes(x.refundKey));
  if (!selection && !due.length) return null;

  async function record(command:RefundPayment) {
    if (busy.current) return;
    busy.current=true;
    setSending(true);
    setPending(command);
    try {
      const outcome=await recordCustomerRefundPaid(command,actorId);
      setResult(outcome);
      if (outcome.state==="recorded" || outcome.state==="already_recorded") {
        setDone(old=>[...old,command.refundKey]);
        setPending(null);
        router.refresh();
      } else if (outcome.state==="check_details") setPending(null);
    } catch { setResult({state:"unknown"}); }
    finally { busy.current=false; setSending(false); }
  }

  function reset() {
    setSelection(null);setResult(null);setPending(null);setMethod("");setReference("");
  }

  return (
    <section id="refunds" aria-label="Refunds" className="scroll-mt-5 rounded-[1.5rem] border border-[var(--rule)] bg-[var(--surface)] p-4 shadow-sm sm:p-6">
      {!selection ? <>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold"><CustomerIcon name="money" className="size-5" /> Refunds due</h2>
        <ul className="grid gap-3">
          {due.slice(0,20).map(refund=><li key={refund.refundKey}>
            <button type="button" onClick={()=>setSelection(refund)}
              className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl bg-[var(--surface-soft)] p-3 text-left">
              <span className="min-w-0">
                <span className="block break-words text-sm font-bold">{refund.drink}</span>
                <span className="block text-xs text-[var(--review-muted)]">{returned.format(new Date(refund.returnedAt))}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2 font-extrabold">{naira(refund.amount)}<CustomerIcon name="chevron" className="size-4" /></span>
            </button>
          </li>)}
        </ul>
        {due.length>20 && <p className="mt-3 text-sm text-[var(--review-muted)]">Older refunds are shown first.</p>}
      </> : <div className="grid gap-3">
        <h2 className="text-lg font-extrabold">
          {result?.state==="recorded" ? "Refund recorded" : result?.state==="already_recorded" ? "Refund already recorded" : "Record refund"}
        </h2>
        <div className="rounded-xl bg-[var(--surface-soft)] p-3">
          <p className="text-xl font-extrabold">{naira(selection.amount)}</p>
          <p className="break-words text-sm text-[var(--review-muted)]">{selection.drink} · {returned.format(new Date(selection.returnedAt))}</p>
        </div>
        {result?.state==="recorded" || result?.state==="already_recorded" ? <>
          <p className="text-sm" role="status">Paid by {result.method==="cash"?"cash":"bank transfer"}.</p>
          <button type="button" className="depot-flow-control justify-self-start" onClick={reset}>Done</button>
        </> : pending ? <>
          <p className="text-sm" role="status">
            {sending?"Saving the payment record…":"Payment record not confirmed. Check it before doing anything else."}
          </p>
          <button type="button" className="primary min-h-12" disabled={sending} onClick={()=>void record(pending)}>Check payment record</button>
        </> : <form className="grid gap-3" onSubmit={event=>{
          event.preventDefault();
          if (!method) return;
          void record({businessId,customerId,refundKey:selection.refundKey,amount:selection.amount,
            method,reference:method==="transfer"?reference.trim():"",requestId:crypto.randomUUID()});
        }}>
          <p className="text-sm">Only mark this paid after the customer gets the money. DepotFlow won’t send it.</p>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-2 text-sm font-bold">How did you pay?</legend>
            {(["cash","transfer"] as const).map(value=><label key={value} className="flex min-h-11 items-center gap-2 rounded-xl border border-[var(--rule)] px-3 text-sm font-semibold">
              <input type="radio" name="refund-method" value={value} checked={method===value} required onChange={()=>{setMethod(value);setResult(null);}} />
              {value==="cash"?"Cash":"Bank transfer"}
            </label>)}
          </fieldset>
          {method==="transfer" && <label className="grid gap-1 text-sm font-bold">Transfer reference
            <input className="min-h-12 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 text-base"
              value={reference} onChange={event=>setReference(event.target.value)} minLength={3} maxLength={80} required />
          </label>}
          {result?.state==="check_details" && <p role="alert" className="text-sm">Couldn’t save this payment. Check the details and whether it’s already in history.</p>}
          <button className="primary min-h-12" type="submit" disabled={!method}>Mark as paid</button>
          <button className="depot-flow-control justify-self-start" type="button" onClick={reset}>Cancel</button>
        </form>}
      </div>}
    </section>
  );
}
