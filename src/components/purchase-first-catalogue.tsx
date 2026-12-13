"use client";

import {useRouter} from "next/navigation";
import {useEffect,useRef,useState,useTransition} from "react";
import {saveFirstCataloguePurchase,type FirstCataloguePurchase} from "@/lib/depot/first-catalogue-purchase";
import {firstCataloguePurchaseKey,purchasePackageLabel,type SealedPurchaseKind} from "@/domain/purchase-catalogue";
import {parseFirstPackDraft} from "@/domain/purchase-draft";
import {deliveryMoney,positiveWhole,type DeliveryReceipt} from "@/domain/stock-deliveries";

export function PurchaseFirstCatalogue({depotId,ownerId,catalogueId,name,units,today,packKind,nbAvailable=0,onBack,onSaved}:{
  depotId:string;ownerId:string;catalogueId:string;name:string;units:number;today:string;packKind?:SealedPurchaseKind;nbAvailable?:number;onBack:()=>void;onSaved:()=>void;
}){
  const router=useRouter();
  const packLabel=purchasePackageLabel(packKind);
  const unitLabel=packKind==="carton_cans"?"cans":"bottles";
  const key=firstCataloguePurchaseKey(ownerId,depotId,catalogueId);
  const draftKey = key + ":draft";
  const [date,setDate]=useState(today);
  const [crates,setCrates]=useState("");
  const [cost,setCost]=useState("");
  const [emptySource,setEmptySource]=useState<""|"none"|"nb">("");
  const [started,setStarted]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [request,setRequest]=useState<FirstCataloguePurchase>();
  const [receipt,setReceipt]=useState<DeliveryReceipt>();
  const [error,setError]=useState("");
  const [pending,start]=useTransition();
  const busy=useRef(false);
  useEffect(()=>{
    const timer=window.setTimeout(()=>{
      try{
        const stored=window.localStorage.getItem(key);
        if(stored){
          const raw:FirstCataloguePurchase=JSON.parse(stored);
          if(raw.depotId!==depotId||raw.ownerId!==ownerId||raw.catalogueId!==catalogueId) throw Error("Wrong scope");
          setRequest(raw);setStarted(true);
        } else {
          const draft=parseFirstPackDraft(localStorage.getItem(draftKey));
          if(draft){
            setDate(draft.date<=today?draft.date:today);setCrates(draft.crates);
            setCost(draft.cost);setEmptySource(draft.emptySource);
          }
        }
        setLoaded(true);
      }catch{setError("This browser cannot safely check a pending purchase. Open Purchase history before trying again.");}
    },0);
    return ()=>window.clearTimeout(timer);
  },[key,draftKey,depotId,ownerId,catalogueId,today]);
  useEffect(()=>{
    if(!loaded||started||receipt)return;
    try{
      if(!crates&&!cost&&!emptySource&&date===today) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey,JSON.stringify({date:date||today,crates,cost,emptySource}));
    }catch{/* In-flight recovery still uses its separate request key. */}
  },[loaded,started,receipt,crates,cost,emptySource,date,today,draftKey]);
  const n=positiveWhole(crates,100000),c=positiveWhole(cost,999999999);
  const allowed = Boolean(packKind) || emptySource==="none" || (emptySource==="nb" && n!==null && n<=nbAvailable);
  function save(){
    if(!loaded||busy.current||!request)return;
    busy.current=true;setStarted(true);
    start(async()=>{
      try{
        const stored=localStorage.getItem(key);
        if(stored&&stored!==JSON.stringify(request)){
          setError("Another purchase is pending. Reload this page to check it.");return;
        }
        localStorage.setItem(key,JSON.stringify(request));
        const result=await saveFirstCataloguePurchase(request);
        if(result.state==="saved"){
          localStorage.removeItem(key);localStorage.removeItem(draftKey);onSaved();setReceipt(result.receipt);setRequest(undefined);setError("");router.refresh();
        }else if(result.state==="rejected"){
          // A confirmed no-write validation rejection may be edited. Unknown
          // outcomes keep the exact original request for receipt recovery.
          if(localStorage.getItem(key)===JSON.stringify(request)) localStorage.removeItem(key);
          setDate(request.receivedOn);setCrates(String(request.crates));setCost(String(request.cost));setEmptySource(request.expectedNbReturns===undefined?"none":"nb");
          setRequest(undefined);setStarted(false);setError(result.message);
        }else{setError(result.message);}
      }catch{setError("The purchase may have saved. Check this same purchase again before entering another.");}
      finally{busy.current=false;}
    });
  }
  if(receipt)return <section role="status" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
    <h2 className="text-lg font-extrabold">Purchase saved</h2>
    <p>{receipt.lines[0].crates*(receipt.lines[0].bottlesPerCrate??units)} {unitLabel} of {name} added · {deliveryMoney(receipt.total)}</p>
    <p className="text-sm">This drink is available in Stock, but Sales isn’t enabled for it yet.</p>
    <button className="depot-flow-control" type="button" onClick={onBack}>Back to drinks</button>
  </section>;
  if(request)return <section className="space-y-3 rounded-xl border border-[var(--rule)] p-4">
    <h2 className="text-lg font-extrabold">Review {name} purchase</h2>
    <p>{request.crates} {packLabel}{request.crates===1?"":"s"} · {request.crates*request.expectedUnits} {unitLabel} · {request.receivedOn}</p>
    <p>Cost: {deliveryMoney(request.crates*request.cost)}{!packKind&&(" · "+(request.expectedNbReturns===undefined?"No empties sent":request.fullEmptiesOut+" NB returned sets out"))}</p>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    {!started&&<button className="depot-flow-control" type="button" onClick={()=>setRequest(undefined)}>Edit purchase</button>}
    <button disabled={pending} className="primary min-h-11 w-full" type="button" onClick={save}>{pending?"Checking…":error?"Check same purchase":"Save purchase"}</button>
  </section>;
  return <form className="space-y-3 rounded-xl border border-[var(--rule)] p-4" onSubmit={e=>{
    e.preventDefault(); if(!loaded||!n||!c||!allowed)return;
    setError("");setRequest({depotId,ownerId,catalogueId,requestId:crypto.randomUUID(),receivedOn:date,crates:n,cost:c,expectedUnits:units,...(packKind?{packKind}:{}),fullEmptiesOut:emptySource==="nb"?n:0, ...(emptySource==="nb"?{expectedNbReturns:nbAvailable}:{})});
  }}>
    <button className="depot-flow-control" type="button" onClick={onBack}>Back to drinks</button>
    <h2 className="text-xl font-extrabold">{name}</h2>
    <p className="text-sm">{units} {unitLabel} per {packLabel}</p>
    <div className="grid grid-cols-2 gap-2">
      <label>{packKind==="carton_cans"?"Cartons received":packKind==="pack_bottles"?"Packs received":"Crates received"}<input inputMode="numeric" required value={crates} onChange={e=>setCrates(e.target.value)}/></label>
      <label>Cost per {packLabel} (₦)<input inputMode="numeric" required value={cost} onChange={e=>setCost(e.target.value)}/></label>
    </div>
    <label>Purchase date<input type="date" max={today} required value={date} onChange={e=>setDate(e.target.value)}/></label>
    {!packKind&&<fieldset className="space-y-2">
      <legend className="text-sm font-semibold">What went out?</legend>
      <label className="flex! items-center gap-2"><input type="radio" name="first-empty-source" checked={emptySource==="none"} onChange={()=>setEmptySource("none")}/> No empties</label>
      {nbAvailable>0&&<label className="flex! items-center gap-2"><input type="radio" name="first-empty-source" checked={emptySource==="nb"} onChange={()=>setEmptySource("nb")}/> NB returned sets</label>}
      {emptySource==="nb"&&<p className="text-sm">{n!==null && n>nbAvailable?"There aren’t enough NB returned sets.":n===null?"Enter the crates received first.":n+" complete NB sets will go out, one per crate received."} {nbAvailable} available.</p>}
      {nbAvailable===0&&<p className="text-sm">This form can only save a first purchase with no empties sent.</p>}
    </fieldset>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    <button className="primary min-h-11 w-full" disabled={!loaded||!n||!c||!allowed}>Review purchase</button>
  </form>;
}
