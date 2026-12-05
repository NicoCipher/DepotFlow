"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { saveOpeningPrices } from "@/app/businesses/[businessId]/drinks/opening-prices/actions";
import { openingPricePackLabel,parseOpeningPrice,type OpeningPriceDrafts,type OpeningPriceRow } from "@/domain/depot-opening-prices";
import { CustomerIcon } from "./customer-icon";

type Fields={cost:string;selling:string;loose:string};
const completed=(r:OpeningPriceRow)=>!!r.selling&&!r.basisChanged&&!r.needsReview&&!!r.units;
const initialFields=(r:OpeningPriceRow):Fields=>r.basisChanged?{cost:"",selling:"",loose:""}:{
  cost:String(r.cost??""),selling:String(r.selling??""),loose:String(r.loose??""),
};
const money=new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",maximumFractionDigits:0});

export function OpeningPricesForm({businessId,initial,checklist}:{businessId:string;initial:OpeningPriceDrafts;checklist:string}){
  const [data,setData]=useState(initial);
  const [drafts,setDrafts]=useState<Record<string,Fields>>({});
  const [editing,setEditing]=useState<string[]>([]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [pending,startTransition]=useTransition();
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState<"all"|"open"|"saved">("all");
  const [focusId,setFocusId]=useState<string|null>(null);
  useEffect(()=>{
    if(!focusId)return;
    const input=document.getElementById(`selling-${focusId}`);
    input?.focus({preventScroll:true});
    input?.scrollIntoView({block:"center"});
  },[focusId,query,filter]);
  const done=data.rows.filter(completed),open=data.rows.filter(r=>!completed(r));
  const changes=data.rows.filter(r=>{
    const d=drafts[r.id],p=initialFields(r);
    return d&&Object.keys(d).some(k=>d[k as keyof Fields].trim()!==p[k as keyof Fields]);
  });
  function save(){
    setError("");setNotice("");
    const lines:Parameters<typeof saveOpeningPrices>[2]=[];
    for(const row of changes){
      const d=drafts[row.id];
      if(!row.kind||!row.units||row.needsReview)continue;
      if(!parseOpeningPrice(d.selling)||(d.cost.trim()&&parseOpeningPrice(d.cost,true)===null)||(d.loose.trim()&&parseOpeningPrice(d.loose)===null)){
        setError(`${row.name}: enter a selling price in ₦50 steps. Cost and loose price can be blank.`);
        setQuery("");setFilter("all");setFocusId(row.id);
        return;
      }
      lines.push({id:row.id,revision:row.revision,kind:row.kind,units:row.units,...d});
    }
    if(!lines.length)return;
    startTransition(async()=>{
      const r=await saveOpeningPrices(businessId,data.selectionRevision,lines);
      if(!r.ok){setError(r.message);return;}
      setData(r.data);setDrafts({});setEditing([]);setFocusId(null);setNotice(`Prices saved for ${lines.length} ${lines.length===1?"drink":"drinks"}.`);
    });
  }
  function render(r:OpeningPriceRow){
    const kind=r.kind&&openingPricePackLabel(r.kind),available=!!kind&&!!r.units&&!r.needsReview;
    const show=available&&(!completed(r)||editing.includes(r.id)), d=drafts[r.id]??initialFields(r);
    const edited=changes.some(x=>x.id===r.id);
    return <fieldset key={r.id} id={`price-${r.id}`} aria-label={r.name} disabled={pending}
      className="min-w-0 space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3.5 sm:p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-lg">
          <CustomerIcon name={kind?.pack==="carton"?"crate":"bottle"} className="size-4"/>
        </span>
        <div className="min-w-0 flex-1"><h3 className="break-words font-bold leading-5">{r.name}</h3>
          <p className="mt-0.5 text-xs text-[var(--review-muted)]">{available&&kind?`${r.units} ${kind.unit}s per ${kind.pack}`:"Pack size needs confirmation"}</p>
        </div>
        {edited?<span className="shrink-0 rounded-full border border-amber-500/50 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200">Unsaved</span>:
          completed(r)&&!show&&<button type="button" className="depot-flow-control shrink-0 gap-1" aria-label={`Edit prices for ${r.name}`}
            onClick={()=>setEditing(e=>[...e,r.id])}><CustomerIcon name="edit" className="size-4"/> Edit</button>}
      </div>
      {completed(r)&&!show&&!!kind&&<p className="text-sm">{money.format(r.selling!)} per {kind.pack}{r.loose?` · ${money.format(r.loose)} per ${kind.unit}`:""}</p>}
      {show&&kind&&<>
        {r.basisChanged&&<p className="text-sm">The pack changed. Enter fresh prices.</p>}
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 sm:grid-cols-3">
          {([["cost",`Cost per ${kind.pack}`],["selling",`Selling price per ${kind.pack}`],["loose",`Selling price per ${kind.unit}`]] as const).map(([key,label])=>
            <label key={key} className={`grid min-w-0 gap-1 text-xs font-semibold ${key==="loose"?"col-span-2 sm:col-span-1":""}`}>
              <span>{key==="cost"?`Cost / ${kind.pack}`:key==="selling"?`Sell / ${kind.pack}`:`Sell / ${kind.unit}`}
                {key==="loose"&&<span className="ml-1 font-normal text-[var(--review-muted)]">if sold loose</span>}</span>
              <span className="relative block">
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-[var(--review-muted)]">₦</span>
                <input id={`${key}-${r.id}`} aria-label={label} type="text" inputMode="numeric" autoComplete="off" maxLength={10}
                  value={d[key]} placeholder="Amount" className="min-h-11 w-full min-w-0 tabular-nums" style={{paddingInlineStart:"2rem"}} onChange={e=>{
                    const value=e.target.value;setDrafts(x=>({...x,[r.id]:{...d,[key]:value}}));setNotice("");setError("");setFocusId(null);
                  }}/></span>
            </label>)}
        </div>
        {Number(d.cost)>0&&Number(d.selling)>0&&Number(d.cost)>Number(d.selling)&&
          <p className="text-sm">Selling below cost. Check the amounts before saving.</p>}
      </>}
    </fieldset>;
  }
  const needle=query.trim().toLocaleLowerCase("en-NG");
  const matching=(r:OpeningPriceRow)=>r.name.toLocaleLowerCase("en-NG").includes(needle);
  const shownOpen=filter==="saved"?[]:open.filter(matching);
  const shownDone=filter==="open"?[]:done.filter(matching);
  const filters=[["all","All",data.rows.length],["open","To price",open.length],["saved","Saved",done.length]] as const;
  return <div className="space-y-4 pb-32">
    <div className="space-y-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-[var(--review-muted)]">Pricing progress</span>
        <strong className="text-sm tabular-nums">{done.length} of {data.rows.length} drinks priced</strong>
      </div>
      <progress aria-label="Pricing progress" className="block h-1.5 w-full overflow-hidden rounded-full accent-emerald-600" value={done.length} max={data.rows.length}/>
      <p className="text-xs leading-5 text-[var(--review-muted)]">Cost and loose prices are optional. Sell in ₦50 steps. Sales stay off.</p>
    </div>
    <div className="space-y-2">
      <label className="sr-only" htmlFor="opening-price-search">Find a drink</label>
      <input id="opening-price-search" type="search" className="w-full" placeholder="Find a drink" maxLength={100}
        value={query} onChange={e=>{setQuery(e.target.value);setFocusId(null);}}/>
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-1" aria-label="Filter drinks">
        {filters.map(([v,label,n])=><button type="button" key={v} aria-pressed={filter===v}
          className={`min-h-10 rounded-lg text-xs font-semibold sm:text-sm ${filter===v?"bg-[var(--surface)] shadow-sm":"text-[var(--review-muted)]"}`}
          onClick={()=>{setFilter(v);setFocusId(null);}}>{label} <span className="ml-0.5 tabular-nums">· {n}</span></button>)}
      </div>
    </div>
    {shownOpen.length>0&&<section aria-label="Still to price" className="space-y-2">
      <h2 className="px-0.5 text-sm font-extrabold">Still to price</h2>{shownOpen.map(render)}
    </section>}
    {shownDone.length>0&&<section aria-label="Saved prices" className="space-y-2">
      <h2 className="px-0.5 text-sm font-extrabold">Saved prices</h2>{shownDone.map(render)}
    </section>}
    {!shownOpen.length&&!shownDone.length&&<p className="rounded-xl border border-[var(--rule)] p-4 text-sm">No drinks match this view.</p>}
    <div aria-label="Bulk price actions" className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--rule)] bg-[var(--background)] px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto grid max-w-3xl gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <p className="font-semibold" role="status">{notice||(changes.length?`${changes.length} unsaved ${changes.length===1?"drink":"drinks"}`:"No unsaved prices")}</p>
          <p className="shrink-0 text-[var(--review-muted)]">Manual save</p>
        </div>
        {error&&<p role="alert" className="text-sm font-semibold">{error}</p>}
        {changes.length>0?<button type="button" onClick={save} disabled={pending} className="primary min-h-12 w-full">
          {pending?"Saving…":"Save prices"} <span className="ml-1">({changes.length})</span>
        </button>:<Link className="primary flex min-h-12 items-center justify-center gap-2" href={checklist}>
          {open.length===0?"Finish pricing":"Back to setup"} <CustomerIcon name="arrow" className="size-4"/>
        </Link>}
      </div>
    </div>
  </div>;
}
