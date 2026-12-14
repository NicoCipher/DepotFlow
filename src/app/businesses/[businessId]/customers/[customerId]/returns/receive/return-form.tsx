"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {fullSetGroups,planActualReturn,type ActualReturn,type EmptyAgreement,type EmptyAgreementBalance,type OwedBottle,type ReturnBrewery} from "@/domain/customer-return-intake";
import {saveCustomerActualReturn} from "./actions";

function Count({ label,value,onChange }:{label:string;value:string;onChange:(v:string)=>void}){
  return <label className="flex! min-w-0 items-center justify-between gap-3 text-sm">
    <span>{label}</span>
    <input value={value} onChange={e=>onChange(e.target.value)} inputMode="numeric" pattern="[0-9]*" maxLength={4}
      placeholder="0" className="w-20! shrink-0 text-right tabular-nums" />
  </label>;
}
function AddLeftover({label,options,onAdd}:{label:string;options:{id:string;label:string}[];onAdd:(id:string)=>void}){
  const id=useId();
  if(!options.length)return null;
  return <div>
    <label className="mb-1 text-sm" htmlFor={id}>{label}</label>
    <select id={id} value="" onChange={e=>{if(e.target.value) onAdd(e.target.value);}}>
      <option value="">Choose a type</option>
      {options.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
    </select>
  </div>;
}

export function ActualReturnForm({actorId,businessId,customerId,date,requestId,owed,bottleTypes,crateOptions,accountHref,agreementBalance=null}:{
  actorId:string;businessId:string;customerId:string;date:string;requestId:string;
  owed:OwedBottle[];bottleTypes:string[];crateOptions:{id:string;label:string}[];accountHref:string;agreementBalance?:EmptyAgreementBalance|null;
}){
  const [full,setFull]=useState<Partial<Record<ReturnBrewery,string>>>({});
  const [bare,setBare]=useState<Record<string,string>>({});
  const [loose,setLoose]=useState<Record<string,string>>({});
  const [fromSets,setFromSets]=useState<Record<string,string>>({});
  const [review,setReview]=useState<ActualReturn|null>(null);
  const [agreement,setAgreement]=useState<EmptyAgreement|null>(null);
  const [agreed,setAgreed]=useState(false);
  const [reason,setReason]=useState("");
  const [retry,setRetry]=useState<{requestId:string;date:string;plan:ActualReturn;agreement?:EmptyAgreement}|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [saved,setSaved]=useState<{plan:ActualReturn;agreement?:EmptyAgreement;stockPosted:boolean}|null>(null);
  const [error,setError]=useState("");
  const [sending,setSending]=useState(false);
  const busy=useRef(false);
  const key=`depotflow:customer-empties-intake:${actorId}:${businessId}:${customerId}`;
  useEffect(()=>{
    const timer=window.setTimeout(()=>{
      try{
        const pending=window.localStorage.getItem(key);
        if(pending)setRetry(JSON.parse(pending));
        setLoaded(true);
      } catch {
        setError("Allow browser storage or use another tab before recording this return.");
      }
    },0);
    return ()=>window.clearTimeout(timer);
  },[key]);

  async function record(){
    if(!loaded||busy.current)return;
    const pending=retry??(review?{requestId,date,plan:review,agreement:agreement??undefined}:null);
    if(!pending)return;
    try{window.localStorage.setItem(key,JSON.stringify(pending));}
    catch{setError("The return wasn’t sent. This browser couldn’t save a safe retry.");return;}
    busy.current=true;setSending(true);setError("");
    try{
      const result=await saveCustomerActualReturn({actorId,businessId,customerId,...pending});
      if(result.ok){
        setSaved({...pending,stockPosted:result.stockPosted});setRetry(null);window.localStorage.removeItem(key);
      } else{
        setError(result.message);
        if(result.retry)setRetry(pending);
        else{setRetry(null);window.localStorage.removeItem(key);setReview(null);}
      }
    } catch {
      setRetry(pending);setError("Return not confirmed. Check this same return before entering it again.");
    } finally {busy.current=false;setSending(false);}
  }

  if(saved)return <section className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
    <h2 className="text-lg font-extrabold">Return recorded</h2>
    <p className="text-sm">{saved.agreement?"The agreed empties balance was cleared.":saved.plan.credits.length?"Matched bottles were deducted from what this customer owed.":"The customer’s balance did not change."}</p>
    <p className="text-sm">{saved.stockPosted ? "Complete sets were added to empties stock by brewery. No money moved." : "No stock or money changed."}</p>
    <Link href={accountHref} className="depot-flow-control">Customer account</Link>
  </section>;

  if(retry||review){
    const plan=retry?.plan??review!;
    const agreedReceipt=retry ? retry.agreement : agreement;
    return <section className="space-y-3 rounded-2xl border border-[var(--rule)] p-4">
      <h2 className="text-lg font-extrabold">{retry?"Check return":"Review return"}</h2>
      {agreedReceipt && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
        <h3 className="font-bold">Balance to clear by agreement</h3>
        <ul aria-label="Agreed balance" className="my-1 space-y-1 text-sm">
          {agreedReceipt.expected.bottles.map(x=><li key={x.name}>{x.name}: {x.quantity} bottles</li>)}
          {agreedReceipt.expected.crates.map(x=><li key={x.id}>{x.name}{x.pockets ? ` · ${x.pockets} pockets` : ""}: {x.quantity} crate{x.quantity===1?"":"s"}</li>)}
        </ul>
        <p className="text-sm">Reason: {agreedReceipt.reason}</p>
      </div>}
      {!!plan.credits.length&&<ul aria-label="Bottles credited" className="space-y-1 text-sm">
        {plan.credits.map(x=><li key={x.bottleType}>{x.bottleType}: {x.quantity} credited · {x.expectedOwed-x.quantity} still owed</li>)}
      </ul>}
      {!!plan.complete.length&&<ul aria-label="Complete sets returned" className="text-sm">
        {plan.complete.map(x=><li key={x.brewery}>{fullSetGroups.find(group=>group.id===x.brewery)?.name}: {x.quantity} complete</li>)}
      </ul>}
      {!!(plan.bare.length||plan.loose.length)&&<ul aria-label="Leftovers returned" className="text-sm">
        {plan.bare.map(x=><li key={x.crateId}>{crateOptions.find(c=>c.id===x.crateId)?.label??"Bare crate"}: {x.quantity} bare</li>)}
        {plan.loose.map(x=><li key={x.bottleType}>{x.bottleType}: {x.quantity} loose</li>)}
      </ul>}
      <p className="text-sm text-stone-600">{agreedReceipt?"Saves the return and clears the agreed empties balance. No sale or money changes.":"Saves the return and credits any matched bottles. No sale or refund."}</p>
      {error&&<p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
      <button type="button" disabled={sending||!loaded} className="primary w-full" onClick={record}>
        {sending?"Checking…":retry?"Check same return":agreedReceipt?"Record and settle":"Record return"}
      </button>
      {!retry&&<button type="button" className="depot-flow-control" onClick={()=>{setError("");setReview(null);}}>Edit counts</button>}
    </section>;
  }

  return <form className="space-y-4" onSubmit={e=>{
    e.preventDefault();
    setError("");
    try{
      if(agreed&&(!agreementBalance||reason.trim().length<8))throw new Error("Add a short reason for the agreement.");
      setReview(planActualReturn(full,loose,bare,agreed?{}:fromSets,agreed?[]:owed));
      setAgreement(agreed&&agreementBalance?{expected:agreementBalance,reason:reason.trim()}:null);
    }
    catch(err){setError(err instanceof Error?err.message:"Check the counts.");}
  }}>
    <header className="space-y-1">
      <h2 className="text-lg font-extrabold">What came back?</h2>
      <p className="text-sm text-stone-600">Enter only the crates and bottles the customer brought back. Leave the other counts blank.</p>
    </header>
    <section className="space-y-2 rounded-2xl border border-[var(--rule)] p-3" aria-labelledby="complete-sets-returned">
      <h2 id="complete-sets-returned" className="font-extrabold">Complete sets</h2>
      <p className="text-xs text-stone-600">Count each crate that came back with all its empty bottles.</p>
      {fullSetGroups.map(x=><Count key={x.id} label={x.name} value={full[x.id]??""}
        onChange={v=>setFull({...full,[x.id]:v})}/>)}
    </section>
    <details className="rounded-2xl border border-[var(--rule)] px-3">
      <summary className="min-h-11 cursor-pointer py-3 font-extrabold">Bare crates and loose bottles</summary>
      <p className="pb-2 text-xs text-stone-600">Use this for loose bottles or crates that aren’t full.</p>
      <div className="space-y-2 pb-2">
        <AddLeftover label="Add crate type" options={crateOptions.filter(x=>!(x.id in bare))} onAdd={id=>setBare({...bare,[id]:""})}/>
        {Object.keys(bare).map(id=><Count key={id} label={crateOptions.find(c=>c.id===id)?.label??id} value={bare[id]} onChange={v=>setBare({...bare,[id]:v})}/>)}
        <AddLeftover label="Add bottle type" options={bottleTypes.filter(id=>!(id in loose)).map(id=>({id,label:id}))} onAdd={id=>setLoose({...loose,[id]:""})}/>
        {Object.keys(loose).map(id=><Count key={id} label={id} value={loose[id]} onChange={v=>setLoose({...loose,[id]:v})}/>)}
      </div>
    </details>
    {(!!owed.length || agreementBalance) && <section className="space-y-2" aria-labelledby="return-extra-options">
      <h2 id="return-extra-options" className="text-sm font-semibold text-stone-600">Extra options for what the customer owes</h2>
      <div className="space-y-2 pb-3">
    {!!owed.length&&<section className="rounded-2xl border border-[var(--rule)] p-3" aria-labelledby="bottles-before-return">
      <h2 id="bottles-before-return" className="font-extrabold">Bottles owed · {owed.reduce((sum,row)=>sum+row.quantity,0)}</h2>
      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
        {owed.map(x=><p className="flex justify-between gap-2 rounded-md bg-stone-50 px-2 py-1.5" key={x.bottleType}><span>{x.bottleType}</span><strong>{x.quantity}</strong></p>)}
      </div>
      {!agreed&&<p className="mt-2 text-xs text-stone-600">Matching loose bottles count toward what’s owed.</p>}
      {!agreed&&owed.some(x=>x.brewery)&&<details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Match bottles inside complete sets</summary>
        <p className="mb-2 text-xs text-stone-600">Enter only the bottles you’ve confirmed by name.</p>
        {owed.filter(x=>x.brewery).map(x=><Count key={x.bottleType} label={x.bottleType} value={fromSets[x.bottleType]??""}
          onChange={v=>setFromSets({...fromSets,[x.bottleType]:v})}/>)}
      </details>}
    </section>}
    {agreementBalance&&<section className="rounded-2xl border border-[var(--rule)] p-3">
      <label className="flex! items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>
        Settle the full empties balance by agreement
      </label>
      {agreed&&<label className="mt-2 text-sm">Reason for the agreement
        <textarea className="mt-1" required minLength={8} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}
          placeholder="What the depot and customer agreed"/>
      </label>}
    </section>}
      </div>
    </section>}
    {error&&<p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
    <button type="submit" disabled={!loaded} className="primary w-full">Review return</button>
  </form>;
}
