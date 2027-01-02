"use client";

import {useEffect, useId, useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {CustomerIcon} from "./customer-icon";
import type {RefundDue} from "@/domain/customer-refunds-due";
import {recordCustomerRefundPaid, type RefundPayment, type RefundResult} from "@/lib/depot/record-customer-refund-paid";
import {decodeRefundRecovery,readRefundRecovery,refundRecoveryKey,sameRefundCommand} from "@/domain/customer-refund-recovery";

const naira = (amount:number) => `₦${amount.toLocaleString("en-NG")}`;
const returned = new Intl.DateTimeFormat("en-NG",{
  day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Africa/Lagos",
});

type Props={refunds:RefundDue[]|null;businessId:string;customerId:string;actorId:string};
export function CustomerRefunds(props:Props) {
  return <ScopedCustomerRefunds key={refundRecoveryKey(props)} {...props}/>;
}
function ScopedCustomerRefunds({refunds,businessId,customerId,actorId}: Props) {
  const router=useRouter();
  const [selection,setSelection]=useState<RefundDue|null>(null);
  const [method,setMethod]=useState<RefundPayment["method"]|"">("");
  const [reference,setReference]=useState("");
  const [pending,setPending]=useState<RefundPayment|null>(null);
  const [result,setResult]=useState<RefundResult|null>(null);
  const [done,setDone]=useState<string[]>([]);
  const [sending,setSending]=useState(false);
  const [storageReady,setStorageReady]=useState(false);
  const [storageError,setStorageError]=useState("");
  const storageKey=refundRecoveryKey({actorId,businessId,customerId});
  useEffect(()=>{
    const timer=window.setTimeout(()=>{
      try {
        const raw=sessionStorage.getItem(storageKey);
        if(raw!==null){
          const recovered=decodeRefundRecovery(raw,{actorId,businessId,customerId});
          if(!recovered){setStorageError("Couldn’t read the saved refund check. Check the payment history before recording another refund.");return;}
          setSelection(recovered.selection);setPending(recovered.command);
          setMethod(recovered.command.method);setReference(recovered.command.reference);
        }
        setStorageReady(true);
      } catch {setStorageError("Keep this tab open and allow browser storage before recording a refund.");}
    },0);
    return()=>window.clearTimeout(timer);
  },[storageKey,actorId,businessId,customerId]);
  const headingId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const origin=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLElement>(null);
  const busy=useRef(false);
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    const element=dialog.current;
    if (!element || !open || !selection) return;
    if (!element.open) { element.showModal(); heading.current?.focus(); }
    return ()=>{if (element.open) element.close();};
  },[open,selection]);
  const due=(refunds??[]).filter(x=>!done.includes(x.refundKey));
  if (!selection && !due.length && !storageError) return null;

  async function record(command:RefundPayment) {
    if (busy.current || !storageReady || !selection) return;
    const scope={actorId,businessId,customerId};
    const next=readRefundRecovery({version:1,actorId,command,selection},scope);
    if(!next){setResult({state:"check_details"});return;}
    busy.current=true;
    setSending(true);
    // Store the exact payment evidence before sending. Do not certify an
    // external payment, repeat on mount, or generate a new request after interruption.
    try {
      try {
        const old=sessionStorage.getItem(storageKey);
        const existing=old===null?null:decodeRefundRecovery(old,scope);
        if(old!==null&&(!existing||!sameRefundCommand(existing.command,command))){
          if(existing){
            setSelection(existing.selection);setPending(existing.command);setResult({state:"unknown"});
            setMethod(existing.command.method);setReference(existing.command.reference);
          } else setStorageError("Couldn’t read the saved refund check. Nothing new was sent.");
          return;
        }
        sessionStorage.setItem(storageKey,JSON.stringify(next));
        setStorageError("");
      } catch {
        setStorageError("This tab can’t keep a safe refund check. Nothing was sent.");
        return;
      }
      setPending(command);
      const outcome=await recordCustomerRefundPaid(command,actorId);
      setResult(outcome);
      if (outcome.state==="recorded" || outcome.state==="already_recorded") {
        setDone(old=>[...old,command.refundKey]);
        setPending(null);
        router.refresh();
      } else if (outcome.state==="check_details") setPending(null);
      if(outcome.state==="recorded"||outcome.state==="already_recorded"||outcome.state==="check_details"){
        // Clear only this request. If cleanup fails, its exact retry remains
        // safe on reload and another refund cannot overwrite it.
        try{
          const old=sessionStorage.getItem(storageKey);
          const existing=old===null?null:decodeRefundRecovery(old,scope);
          if(existing&&sameRefundCommand(existing.command,command)){sessionStorage.removeItem(storageKey);setStorageError("");}
          else if(old!==null)setStorageError("Another saved refund check is still in this tab. Reload to check it.");
          else setStorageError("");
        } catch {setStorageError("The saved refund check could not be cleared. Reload and check that record before entering another refund.");}
      }
    } catch { setResult({state:"unknown"}); }
    finally { busy.current=false; setSending(false); }
  }

  const paid=result?.state==="recorded" || result?.state==="already_recorded";
  function dismiss() {
    dialog.current?.close();
    if (origin.current?.isConnected) origin.current.focus();
    setOpen(false);
    if (!pending) {
      setSelection(null);setResult(null);setMethod("");setReference("");
    }
    requestAnimationFrame(()=>{
      if (origin.current?.isConnected) origin.current.focus();
      else if (panel.current?.getClientRects().length) panel.current.focus();
      else document.getElementById("return-screen-title")?.focus();
    });
  }

  return (
    <section ref={panel} tabIndex={-1} id="refunds" aria-label="Refunds" className="scroll-mt-5 rounded-[1.5rem] border border-[var(--rule)] bg-[var(--surface)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold"><CustomerIcon name="money" className="size-5" /> {due.length>0 ? "Refunds due" : "Refund record"}</h2>
      {storageError&&<p role="alert" className="mb-3 text-sm">{storageError}</p>}
      {selection && (pending || paid) ? (
        <button type="button" onClick={event=>{origin.current=event.currentTarget;setOpen(true);}} className="depot-flow-control">
          {pending?"Check refund record":"View refund record"}
        </button>
      ) : (
        <ul className="divide-y divide-[var(--rule)]">
          {due.slice(0,20).map(refund=>(
            <li key={refund.refundKey}>
              <button type="button" onClick={event=>{origin.current=event.currentTarget;setSelection(refund);setOpen(true);}}
                className="flex min-h-[3.75rem] w-full items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-[var(--identity-accent)]">
                <span className="min-w-0">
                  <span className="block break-words text-sm font-bold">{refund.drink}</span>
                  <span className="block text-xs text-[var(--review-muted)]">{returned.format(new Date(refund.returnedAt))}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 font-extrabold tabular-nums">{naira(refund.amount)}
                  <CustomerIcon name="chevron" className="size-4 text-[var(--review-muted)]" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {due.length>20 && <p className="mt-3 text-sm text-[var(--review-muted)]">Older refunds are shown first.</p>}
      {selection && <dialog ref={dialog} aria-labelledby={headingId} onCancel={event=>{event.preventDefault();dismiss();}}
        className="fixed inset-x-0 inset-y-auto bottom-0 m-0 max-h-[calc(100dvh-1rem)] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-[1.75rem] border border-[var(--rule)] bg-[var(--surface)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-slate-950/55 sm:inset-0 sm:m-auto sm:w-[min(calc(100%_-_2rem),28rem)] sm:rounded-[1.75rem]">
        <div className="grid gap-4 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl">
                <CustomerIcon name={paid?"check":"money"} className="size-5" />
              </span>
              <h2 ref={heading} id={headingId} tabIndex={-1} className="text-lg font-extrabold tracking-tight outline-none">
                {result?.state==="recorded" ? "Refund recorded" : result?.state==="already_recorded" ? "Refund already recorded" : "Record refund"}
              </h2>
            </div>
            <button type="button" aria-label="Close refund" onClick={dismiss}
              className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--review-muted)] hover:bg-[var(--surface-soft)]">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
          </header>
          <div className="grid gap-1 rounded-2xl bg-[var(--surface-soft)] p-4">
            <p className="text-xs font-bold text-[var(--review-muted)]">{paid ? "Refund paid" : pending ? "Refund amount" : "Refund due"}</p>
            <p className="break-words text-[clamp(1.8rem,9vw,2.5rem)] leading-none font-extrabold tracking-tight tabular-nums">{naira(selection.amount)}</p>
            <p className="mt-1 break-words text-sm font-semibold">{selection.drink}</p>
            <p className="text-xs text-[var(--review-muted)]">Returned {returned.format(new Date(selection.returnedAt))}</p>
          </div>
          {paid ? <>
            <p className="text-sm" role="status">Paid by {result.method==="cash"?"cash":"bank transfer"}.</p>
            <button type="button" className="primary min-h-12 w-full" onClick={dismiss}>Done</button>
          </> : pending ? <>
            <p className="text-sm" role="status">
              {sending?"Saving the payment record…":"Payment record not confirmed. Check it before doing anything else."}
            </p>
            <button type="button" className="primary min-h-12 w-full" disabled={sending} onClick={()=>void record(pending)}>Check payment record</button>
          </> : <form className="grid gap-4" onSubmit={event=>{
            event.preventDefault();
            if (!method) return;
            void record({businessId,customerId,refundKey:selection.refundKey,amount:selection.amount,
              method,reference:method==="transfer"?reference.trim():"",requestId:crypto.randomUUID()});
          }}>
            <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2.5 border-0 p-0">
              <legend className="mb-2 text-sm font-bold">How did you pay?</legend>
              {(["cash","transfer"] as const).map(value=>(
                <label key={value} className="relative m-0 min-w-0 cursor-pointer">
                  <input type="radio" name={headingId+"-method"} value={value}
                    className="peer sr-only" checked={method===value} required onChange={()=>{setMethod(value);setResult(null);}} />
                  <span className="flex min-h-[3.25rem] items-center gap-2 rounded-xl border border-[var(--rule)] px-2.5 py-2 text-sm font-bold peer-checked:border-[var(--identity-accent)] peer-checked:bg-[var(--surface-soft)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--identity-accent)]">
                    <CustomerIcon name={method===value?"check":value==="cash"?"money":"depot"} className="size-[1.125rem] shrink-0 text-[var(--identity-accent)]" />
                    {value==="cash"?"Cash":"Bank transfer"}
                  </span>
                </label>
              ))}
            </fieldset>
            {method==="transfer" && <label className="m-0 grid gap-1.5 text-sm font-bold">Transfer reference
              <input className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-base"
                value={reference} onChange={event=>setReference(event.target.value)} minLength={3} maxLength={80} required />
            </label>}
            {storageError&&<p role="alert" className="text-sm">{storageError}</p>}
            {result?.state==="check_details" && <p role="alert" className="text-sm">Couldn’t save this payment. Check the details and whether it’s already in history.</p>}
            <div className="grid gap-2.5">
              <button className="primary min-h-12 w-full" type="submit" disabled={!method||!storageReady||!!storageError}>Mark as paid</button>
              <p className="text-center text-xs leading-relaxed text-[var(--review-muted)]">Only after you’ve paid. DepotFlow doesn’t send money.</p>
            </div>
          </form>}
        </div>
      </dialog>}
    </section>
  );
}
