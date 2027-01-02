"use client";

import Link from "next/link";
import { withBoundedSaleDraftLock } from "@/domain/sale-draft-lock";
import { CustomerIcon, type CustomerIconName } from "@/components/customer-icon";
import { useEffect, useId, useRef, useState } from "react";
import {fullSetGroups,planActualReturn,recordedReturnReceiptCopy,type ActualReturn,type CrateReturnCredit,type EmptyAgreement,type EmptyAgreementBalance,type OwedBottle,type ReturnBrewery} from "@/domain/customer-return-intake";
import {saveCustomerActualReturn,checkHeldV2Return} from "./actions";
import { isHeldV2Return, isReturnClaimEpoch, heldReturnClaimStillMatches } from "@/domain/held-return-recovery";

function Count({ label,value,onChange,icon,legacy=false }:{label:string;value:string;onChange:(v:string)=>void;icon?:CustomerIconName;legacy?:boolean}){
  if(legacy)return <label className="flex! min-w-0 items-center justify-between gap-3 text-sm">
    <span>{label}</span>
    <input value={value} onChange={e=>onChange(e.target.value)} inputMode="numeric" pattern="[0-9]*" maxLength={4}
      placeholder="0" className="w-20! shrink-0 text-right tabular-nums" />
  </label>;
  return <label className="flex! min-h-14 min-w-0 items-center justify-between gap-3 px-1 py-2 text-sm">
    <span className="flex min-w-0 items-center gap-3 font-semibold">{icon&&<CustomerIcon name={icon} className="size-5 shrink-0 text-[var(--review-muted)]"/>}<span className="break-words">{label}</span></span>
    <input value={value} onChange={e=>onChange(e.target.value)} inputMode="numeric" pattern="[0-9]*" maxLength={4}
      placeholder="0" className="min-h-11 w-20! shrink-0 text-right tabular-nums" />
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

export function ActualReturnForm({actorId,businessId,customerId,date,requestId,owed,bottleTypes,crateOptions,accountHref,agreementBalance=null,stockOnly=false,countsFirst=false,canUseV2=false,owedCrates=[],legacyPresentation=false}:{
  actorId:string;businessId:string;customerId:string;date:string;requestId:string;
  owed:OwedBottle[];bottleTypes:string[];crateOptions:{id:string;label:string}[];accountHref:string;agreementBalance?:EmptyAgreementBalance|null;stockOnly?:boolean;countsFirst?:boolean;canUseV2?:boolean;owedCrates?:{crateId:string;quantity:number}[];legacyPresentation?:boolean;
}){
  const [full,setFull]=useState<Partial<Record<ReturnBrewery,string>>>({});
  const [bare,setBare]=useState<Record<string,string>>({});
  const [loose,setLoose]=useState<Record<string,string>>({});
  const [fromSets,setFromSets]=useState<Record<string,string>>({});
  const [review,setReview]=useState<ActualReturn|null>(null);
  const [applied,setApplied]=useState<Record<string,string>>({});
  const [crateChoice,setCrateChoice]=useState<{crateId:string;quantity:string}>({crateId:"",quantity:""});
  const [agreement,setAgreement]=useState<EmptyAgreement|null>(null);
  const [agreed,setAgreed]=useState(false);
  const [reason,setReason]=useState("");
  const [retry,setRetry]=useState<{requestId:string;date:string;plan:ActualReturn;agreement?:EmptyAgreement;version?:2;crateCredit?:CrateReturnCredit}|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [saved,setSaved]=useState<{plan:ActualReturn;agreement?:EmptyAgreement;stockPosted:boolean;version?:2;crateCredit?:CrateReturnCredit}|null>(null);
  const [error,setError]=useState("");
  const [sending,setSending]=useState(false);
  const busy=useRef(false);
  const reviewEpoch=useRef<string|null>(null);
  const key=`depotflow:customer-empties-intake:${actorId}:${businessId}:${customerId}`;
  const epochKey=`${key}:claim-epoch`;
  useEffect(()=>{
    const sync=()=>{
      try{
        const pending=window.localStorage.getItem(key);
        setRetry(pending?JSON.parse(pending):null);
        setLoaded(true);
      } catch {
        setLoaded(false);
        setError("Allow browser storage or use another tab before recording this return.");
      }
    };
    const storage=(event:StorageEvent)=>{
      if(busy.current || (event.key!==key && event.key!==null))return;
      if(event.key===key && event.newValue!==null){
        // Even a marker that has since cleared invalidates this tab's old
        // review. The owner must explicitly review before a distinct return.
        setReview(null);
      }
      sync();
    };
    const timer=window.setTimeout(sync,0);
    if(navigator.locks)window.addEventListener("storage",storage);
    return ()=>{window.clearTimeout(timer);window.removeEventListener("storage",storage);};
  },[key]);

  const matching = countsFirst ? review?.credits ?? [] : [];
  const matchingCrates=canUseV2&&countsFirst ? owedCrates.flatMap(row=>{
    const returned=review?.bare.find(x=>x.crateId===row.crateId)?.quantity??0;
    return returned>0 ? [{...row,cap:Math.min(returned,row.quantity)}] : [];
  }) : [];
  const chosenCrate=matchingCrates.find(x=>x.crateId===crateChoice.crateId);
  const crateQuantity=Number(crateChoice.quantity||0);
  const badCrate=Boolean(crateChoice.quantity&&(!chosenCrate||!/^\d{1,4}$/.test(crateChoice.quantity)||crateQuantity>chosenCrate.cap));
  const crateCredit=chosenCrate&&!badCrate&&crateQuantity>0 ? {crateId:chosenCrate.crateId,expectedOwed:chosenCrate.quantity,quantity:crateQuantity} : undefined;
  const invalidAllocation = badCrate || matching.some(row=>{
    const value=applied[row.bottleType]??"";
    return value!==""&&(!/^\d{1,4}$/.test(value)||Number(value)>row.quantity);
  });
  const currentPlan = review && countsFirst ? {...review,credits:matching.flatMap(row=>{
    const quantity=Number(applied[row.bottleType]??0);
    return quantity>0&&quantity<=row.quantity ? [{...row,quantity,fromFullSets:0}] : [];
  })} : review;

  async function checkV2Return(writeAgain=false){
    if(!loaded||busy.current||!retry||retry.version!==2||!isHeldV2Return(retry))return;
    if(writeAgain&&!canUseV2)return;
    const locks=navigator.locks;
    if(!locks){setError("This browser cannot safely check which return is pending. Open the same owner on a browser that supports return recovery.");return;}
    busy.current=true;setSending(true);setError("");
    let original:string|null=null, claimEpoch:string|null=null;
    try{
      await withBoundedSaleDraftLock(locks,key,()=>{
        const current=window.localStorage.getItem(key);
        const stored=current===null?null:JSON.parse(current);
        if(current===null||JSON.stringify(stored)!==JSON.stringify(retry)){
          setRetry(stored);setReview(null);return;
        }
        original=current;claimEpoch=window.localStorage.getItem(epochKey);
      });
      if(original===null){
        setError("This pending return changed. Check it again before recording.");
        return;
      }
      if(!isReturnClaimEpoch(claimEpoch)){
        // The historic body may still be checked from its original receipt,
        // but this browser cannot safely release or resubmit its missing claim.
        if(writeAgain){setError("This older pending return has no safe retry reference. Check the saved receipt first.");return;}
        const proof=await checkHeldV2Return({actorId,businessId,customerId,...retry});
        await withBoundedSaleDraftLock(locks,key,()=>{
          const current=window.localStorage.getItem(key);
          if(current!==original||window.localStorage.getItem(epochKey)!==claimEpoch){
            setRetry(current?JSON.parse(current):null);setReview(null);
            setError("This pending return changed while checking. Check it again.");
            return;
          }
          setError(proof.ok?"This exact return was already recorded. The old browser reference could not be safely cleared. Review the customer’s previous returns.":proof.message);
        });
        return;
      }
      const result=await (writeAgain?saveCustomerActualReturn:checkHeldV2Return)({actorId,businessId,customerId,...retry});
      if(!result.ok){
        // Even a terminal response to a retry is not proof of absence of a
        // previous committed request. Keep the original marker unchanged.
        setError(result.message);
        return;
      }
      let accepted=false;
      await withBoundedSaleDraftLock(locks,key,()=>{
        const current=window.localStorage.getItem(key);
        if(!heldReturnClaimStillMatches(current,window.localStorage.getItem(epochKey),original!,claimEpoch)){
          setRetry(current?JSON.parse(current):null);setReview(null);
          setError("This pending return changed while checking. Check it again.");
          return;
        }
        window.localStorage.removeItem(key);
        if(window.localStorage.getItem(key)!==null)throw new Error("Pending return cleanup could not be confirmed.");
        accepted=true;
      });
      if(accepted){setSaved({...retry,stockPosted:true});setRetry(null);}
    }catch{setError("Return not confirmed. Check this same return before entering it again.");}
    finally{busy.current=false;setSending(false);}
  }

  async function record(){
    // Check must never call the writer for an existing V2 request.
    if(retry?.version===2){await checkV2Return();return;}

    if(!loaded||busy.current||(!retry&&invalidAllocation))return;
    const pending=retry??(currentPlan?{requestId,date,plan:currentPlan,agreement:agreement??undefined,version:canUseV2&&!agreement?2 as const:undefined,crateCredit}:null);
    if(!pending)return;
    if (!legacyPresentation && !retry && pending.version!==2 && (pending.plan.bare.length || pending.plan.loose.length)) {
      setError("Stock posting for bare crates and loose bottles is not available in this draft.");
      return;
    }
    busy.current=true;setSending(true);setError("");
    const locks=navigator.locks;
    if(pending.version===2&&!locks){
      setError("This browser cannot safely hold a return for recovery. Use a supported browser before recording these counts.");
      busy.current=false;setSending(false);return;
    }
    const reviewedAtEpoch=reviewEpoch.current;
    const serialized=JSON.stringify(pending);
    let claimedEpoch:string|null=null;
    const clear=async ()=>{
      if(!locks){window.localStorage.removeItem(key);return true;}
      let cleared=false;
      try {
        await withBoundedSaleDraftLock(locks,key,()=>{
          const current=window.localStorage.getItem(key);
          if(pending.version===2&&!heldReturnClaimStillMatches(current,window.localStorage.getItem(epochKey),serialized,claimedEpoch)){
            setRetry(current?JSON.parse(current):null);setReview(null);
            setError("This pending return changed while checking. Check it again.");
            return;
          }
          if(current===serialized){
            window.localStorage.removeItem(key);
            cleared=window.localStorage.getItem(key)===null;
          }
        });
      } catch {
        // Keep the durable marker if cleanup is uncertain. A later check
        // uses the exact original request.
        if(pending.version===2){setRetry(pending);setError("The return reply arrived, but the pending reference could not be cleared. Check this same return.");}
      }
      return pending.version===2?cleared:true;
    };
    try{
      if(!locks)window.localStorage.setItem(key,serialized);
      else {
        let claimed=false;
        await withBoundedSaleDraftLock(locks,key,()=>{
          const current=window.localStorage.getItem(key);
          if(current!==null){
            const held=JSON.parse(current);
            if(!retry||held.requestId!==pending.requestId||JSON.stringify(held)!==serialized){
              setReview(null);
              setRetry(held);
              setError("Check the return already open in this browser first.");
              return;
            }
          } else if(retry){
            setRetry(null);
            setReview(null);
            setError("This return is no longer pending in this browser. Check previous returns before starting again.");
            return;
          }
          if(!retry){
            // A settled peer claim must invalidate an earlier Review even
            // if this tab never received its storage events.
            if(window.localStorage.getItem(epochKey)!==reviewedAtEpoch){
              setReview(null);
              setError("Another tab started a return. Review these counts again before recording.");
              return;
            }
            // Persist the new epoch before the marker. A partial local write
            // can only require a new Review; it cannot send the request.
            const epoch=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
            window.localStorage.setItem(epochKey,epoch);
            if(window.localStorage.getItem(epochKey)!==epoch)throw new Error("Return claim was not stored.");
            claimedEpoch=epoch;
          }
          window.localStorage.setItem(key,serialized);
          if(window.localStorage.getItem(key)!==serialized)throw new Error("Pending return was not stored.");
          claimed=true;
        });
        if(!claimed){busy.current=false;setSending(false);return;}
      }
    } catch{
      setError(locks?"The return wasn’t sent. Check whether another tab is recording a return, then try again.":"The return wasn’t sent. This browser couldn’t save a safe retry.");
      busy.current=false;setSending(false);return;
    }
    try{
      const result=await saveCustomerActualReturn({actorId,businessId,customerId,...pending});
      if(result.ok){
        if(await clear()){setSaved({...pending,stockPosted:result.stockPosted});setRetry(null);}
      } else{
        setError(result.message);
        if(result.retry)setRetry(pending);
        else if(await clear()){setRetry(null);setReview(null);}
      }
    } catch {
      setRetry(pending);setError("Return not confirmed. Check this same return before entering it again.");
    } finally {busy.current=false;setSending(false);}
  }

  if(saved){
    const receipt=recordedReturnReceiptCopy(saved);
    return <section className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
      <h2 className="text-lg font-extrabold">Return recorded</h2>
      {receipt.counted&&<p className="text-sm">{receipt.counted}</p>}
      {receipt.balance&&<p className="text-sm">{receipt.balance}</p>}
      {receipt.crateAllocation&&<p className="text-sm">{receipt.crateAllocation}</p>}
      <p className="text-sm">{receipt.stockAndMoney}</p>
      <Link href={accountHref} className="depot-flow-control">Customer account</Link>
    </section>;
  }

  if(retry?.version===2&&!isHeldV2Return(retry))return <section className="space-y-3 rounded-2xl border border-[var(--rule)] p-4">
    <h2 className="text-lg font-extrabold">Check return</h2>
    <p role="alert">The saved return details could not be checked. Keep this browser’s pending return and review previous returns before recording it again.</p>
    <Link href={accountHref} className="depot-flow-control">Customer account</Link>
  </section>;

  if(retry||review){
    const plan=retry?.plan??currentPlan!;
    const agreedReceipt=retry ? retry.agreement : agreement;
    const plannedCrate=retry ? retry.crateCredit : crateCredit;
    const unavailable=!legacyPresentation&&!retry&&!canUseV2&&Boolean(plan.bare.length||plan.loose.length);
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
      {!retry&&matching.length>0&&<fieldset className="space-y-2 rounded-xl bg-[var(--surface-soft)] p-3" aria-label="Apply a return to the balance">
        <legend className="font-bold">Apply to what they owe?</legend>
        {matching.map(row=><div key={row.bottleType} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div><p className="text-sm font-semibold">{row.bottleType}</p><p className="text-xs text-[var(--review-muted)]">{row.expectedOwed} owed · up to {row.quantity} can go toward it</p></div>
          <label className="text-xs font-semibold">Apply<input aria-label={`Apply ${row.bottleType} to balance`} inputMode="numeric" value={applied[row.bottleType]??""} placeholder="0"
            onChange={event=>setApplied({...applied,[row.bottleType]:event.target.value})} className="ml-1 min-h-11 w-16! text-right"/></label>
        </div>)}
        {invalidAllocation&&<p role="alert" className="text-sm text-red-800">Enter a whole count up to the amount shown.</p>}
      </fieldset>}
      {!retry&&matchingCrates.length>0&&<fieldset className="space-y-2 rounded-xl bg-[var(--surface-soft)] p-3" aria-label="Apply crates to the balance">
        <legend className="font-bold">Apply crates to what they owe?</legend>
        <label className="block text-sm">Crate type <select aria-label="Crate type" className="min-h-11 w-full" value={crateChoice.crateId} onChange={e=>setCrateChoice({crateId:e.target.value,quantity:""})}>
          <option value="">Just record them</option>
          {matchingCrates.map(row=><option key={row.crateId} value={row.crateId}>{crateOptions.find(x=>x.id===row.crateId)?.label} · {row.quantity} owed</option>)}
        </select></label>
        {chosenCrate&&<label className="block text-sm">How many to apply? (up to {chosenCrate.cap})<input inputMode="numeric" className="min-h-11 w-full" value={crateChoice.quantity}
          onChange={e=>setCrateChoice({...crateChoice,quantity:e.target.value})}/></label>}
        {badCrate&&<p role="alert" className="text-sm text-red-800">Enter a whole count up to the amount shown.</p>}
      </fieldset>}
      {plannedCrate&&<p className="text-sm">Crates: {plannedCrate.quantity} applied · {plannedCrate.expectedOwed-plannedCrate.quantity} still owed.</p>}
      {!legacyPresentation && !agreedReceipt && !plannedCrate && !plan.credits.length && <p className="text-sm">Customer debt: no change.</p>}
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
      <p className="text-sm text-stone-600">{agreedReceipt?"Saves the return and clears the agreed empties balance. No sale or money changes.":legacyPresentation?"Saves the return and credits any matched bottles. No sale or refund.":"No sale or refund."}</p>
      {error&&<p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
      {unavailable && <p role="status" className="text-sm text-[var(--review-muted)]">Preview only for bare crates and loose bottles. Stock posting is not enabled in this draft.</p>}
      <button type="button" disabled={sending||!loaded||(!retry && (invalidAllocation||unavailable))} className="primary w-full" onClick={record}>
        {sending?"Checking…":retry?"Check same return":agreedReceipt?"Record and settle":"Record return"}
      </button>
      {retry?.version===2&&canUseV2&&<button type="button" disabled={sending||!loaded} className="secondary w-full" onClick={()=>void checkV2Return(true)}>Retry same return</button>}
      {retry?.version===2&&<p className="text-xs text-[var(--review-muted)]">{canUseV2?"Checking only looks for the saved receipt. Retry submits these same counts with the original return reference, never a new return.":"Checking only looks for the saved receipt. Retry is not available on this screen."}</p>}
      {!retry&&<button type="button" className="depot-flow-control" onClick={()=>{setError("");setReview(null);}}>Edit counts</button>}
    </section>;
  }

  const completeCounts=fullSetGroups.map(x=><Count key={x.id} icon="crate" legacy={legacyPresentation} label={x.name} value={full[x.id]??""} onChange={v=>setFull({...full,[x.id]:v})}/>);
  const leftoverCounts=<>
    <AddLeftover label="Add crate type" options={crateOptions.filter(x=>!(x.id in bare))} onAdd={id=>setBare({...bare,[id]:""})}/>
    {Object.keys(bare).map(id=><Count key={id} legacy={legacyPresentation} label={crateOptions.find(c=>c.id===id)?.label??id} value={bare[id]} onChange={v=>setBare({...bare,[id]:v})}/>)}
    <AddLeftover label="Add bottle type" options={bottleTypes.filter(id=>!(id in loose)).map(id=>({id,label:id}))} onAdd={id=>setLoose({...loose,[id]:""})}/>
    {Object.keys(loose).map(id=><Count key={id} legacy={legacyPresentation} label={id} value={loose[id]} onChange={v=>setLoose({...loose,[id]:v})}/>)}
  </>;
  const debtPanel=!countsFirst&&!stockOnly&&!!owed.length&&<section className="rounded-2xl border border-[var(--rule)] p-3" aria-labelledby="bottles-before-return">
      <h2 id="bottles-before-return" className="font-extrabold">Bottles owed · {owed.reduce((sum,row)=>sum+row.quantity,0)}</h2>
      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
        {owed.map(x=><p className="flex justify-between gap-2 rounded-md bg-stone-50 px-2 py-1.5" key={x.bottleType}><span>{x.bottleType}</span><strong>{x.quantity}</strong></p>)}
      </div>
      {!agreed&&<p className="mt-2 text-xs text-stone-600">Matching loose bottles count toward what’s owed.</p>}
      {!agreed&&owed.some(x=>x.brewery)&&<details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Match bottles inside complete sets</summary>
        <p className="mb-2 text-xs text-stone-600">Enter only the bottles you’ve confirmed by name.</p>
        {owed.filter(x=>x.brewery).map(x=><Count key={x.bottleType} legacy={legacyPresentation} label={x.bottleType} value={fromSets[x.bottleType]??""}
          onChange={v=>setFromSets({...fromSets,[x.bottleType]:v})}/>)}
      </details>}
    </section>;
  const agreementPanel=!stockOnly&&agreementBalance&&<section className="rounded-2xl border border-[var(--rule)] p-3">
      <label className="flex! items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>
        Settle the full empties balance by agreement
      </label>
      {agreed&&<label className="mt-2 text-sm">Reason for the agreement
        <textarea className="mt-1" required minLength={8} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}
          placeholder="What the depot and customer agreed"/>
      </label>}
    </section>;
  return <form className="space-y-4" onSubmit={e=>{
    e.preventDefault();
    setError("");
    try{
      if(agreed&&(!agreementBalance||reason.trim().length<8))throw new Error("Add a short reason for the agreement.");
      setApplied({});
      setCrateChoice({crateId:"",quantity:""});
      const plan=planActualReturn(full,loose,bare,agreed||stockOnly||countsFirst?{}:fromSets,agreed||stockOnly?[]:owed);
      if(navigator.locks)reviewEpoch.current=window.localStorage.getItem(epochKey);
      setReview(plan);
      setAgreement(!stockOnly&&agreed&&agreementBalance?{expected:agreementBalance,reason:reason.trim()}:null);
    }
    catch(err){setError(err instanceof Error?err.message:"Check the counts.");}
  }}>
    {legacyPresentation?<>{debtPanel}{agreementPanel}
      <section className="space-y-2 rounded-2xl border border-[var(--rule)] p-3" aria-labelledby="complete-sets-returned">
        <h2 id="complete-sets-returned" className="font-extrabold">Complete sets</h2>
        <p className="text-xs text-stone-600">A crate with all its empty bottles.</p>
        {completeCounts}
      </section>
      <details className="rounded-2xl border border-[var(--rule)] px-3">
        <summary className="min-h-11 cursor-pointer py-3 font-extrabold">Bare crates and loose bottles</summary>
        <div className="space-y-2 pb-2">{leftoverCounts}</div>
      </details>
    </>:<>
      <h2 className="text-lg font-extrabold">What came back?</h2>
      <section className="space-y-1" aria-labelledby="complete-sets-returned">
        <h2 id="complete-sets-returned" className="text-sm font-bold">Complete sets</h2>
        <div className="divide-y divide-[var(--rule)] border-y border-[var(--rule)]">{completeCounts}</div>
      </section>
      <details className="group border-b border-[var(--rule)]">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-1 py-2 [&::-webkit-details-marker]:hidden">
          <CustomerIcon name="bottle" className="size-5 shrink-0 text-[var(--review-muted)]"/>
          <span className="min-w-0 flex-1 text-sm font-semibold">Bare crates and loose bottles</span>
          <CustomerIcon name="chevron" className="size-5 shrink-0 text-[var(--review-muted)] group-open:rotate-90"/>
        </summary>
        <div className="space-y-2 pb-2">{leftoverCounts}</div>
      </details>
      {debtPanel}{agreementPanel}
    </>}
    {error&&<p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
    <button type="submit" disabled={!loaded} className="primary w-full">Review return</button>
  </form>;
}
