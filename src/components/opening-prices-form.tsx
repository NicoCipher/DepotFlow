"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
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
        document.getElementById(`price-${row.id}`)?.scrollIntoView({block:"center"});
        return;
      }
      lines.push({id:row.id,revision:row.revision,kind:row.kind,units:row.units,...d});
    }
    if(!lines.length)return;
    startTransition(async()=>{
      const r=await saveOpeningPrices(businessId,data.selectionRevision,lines);
      if(!r.ok){setError(r.message);return;}
      setData(r.data);setDrafts({});setEditing([]);setNotice(`Prices saved for ${lines.length} ${lines.length===1?"drink":"drinks"}.`);
    });
  }
  function render(r:OpeningPriceRow){
    const kind=r.kind&&openingPricePackLabel(r.kind),available=!!kind&&!!r.units&&!r.needsReview;
    const show=available&&(!completed(r)||editing.includes(r.id)), d=drafts[r.id]??initialFields(r);
    return <fieldset key={r.id} id={`price-${r.id}`} aria-label={r.name} disabled={pending} className="space-y-2 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3">
      <div className="flex justify-between gap-2">
        <div><h3 className="font-bold">{r.name}</h3>
          <p className="text-sm text-[var(--review-muted)]">{available&&kind?`${r.units} ${kind.unit}s per ${kind.pack}`:"Pack size needs confirmation"}</p>
        </div>
        {completed(r)&&!show&&<button type="button" className="depot-flow-control" aria-label={`Edit prices for ${r.name}`}
          onClick={()=>setEditing(e=>[...e,r.id])}>Edit</button>}
      </div>
      {completed(r)&&!show&&!!kind&&<p className="text-sm">{money.format(r.selling!)} per {kind.pack}{r.loose?` · ${money.format(r.loose)} per ${kind.unit}`:""}</p>}
      {show&&kind&&<>
        {r.basisChanged&&<p className="text-sm">The pack changed. Enter fresh prices.</p>}
        <div className="grid grid-cols-2 gap-2">
          {([["cost",`Cost per ${kind.pack}`],["selling",`Selling price per ${kind.pack}`],["loose",`Selling price per ${kind.unit}`]] as const).map(([key,label])=>
            <label key={key} className={`grid gap-1 text-xs font-semibold ${key==="loose"?"col-span-2":""}`}>
              <span>{label}{key==="loose"?" (if sold loose)":""}</span>
              <span className="flex items-center gap-1"><span aria-hidden="true">₦</span>
                <input aria-label={label} type="text" inputMode="numeric" autoComplete="off" maxLength={10}
                  value={d[key]} className="w-full min-w-0" onChange={e=>{
                    const value=e.target.value;setDrafts(x=>({...x,[r.id]:{...d,[key]:value}}));setNotice("");
                  }}/></span>
            </label>)}
        </div>
        {Number(d.cost)>0&&Number(d.selling)>0&&Number(d.cost)>Number(d.selling)&&
          <p className="text-sm">Selling below cost. Check the amounts before saving.</p>}
      </>}
    </fieldset>;
  }
  return <div className="space-y-4">
    <p className="font-semibold" role="status">{notice||`${done.length} of ${data.rows.length} drinks priced`}</p>
    <p className="text-sm text-[var(--review-muted)]">Leave rows blank to price later. Cost is optional. Use ₦50 steps for selling prices.</p>
    {open.length>0&&<section aria-label="Still to price" className="space-y-2"><h2 className="font-extrabold">Still to price ({open.length})</h2>{open.map(render)}</section>}
    {done.length>0&&<section aria-label="Saved prices" className="space-y-2"><h2 className="font-extrabold">Saved prices ({done.length})</h2>{done.map(render)}</section>}
    <div className="sticky bottom-0 z-10 space-y-2 border-t border-[var(--rule)] bg-[var(--background)] py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {error&&<p role="alert" className="text-sm font-semibold">{error}</p>}
      {changes.length>0?<button type="button" onClick={save} disabled={pending} className="primary min-h-12 w-full">
        {pending?"Saving…":"Save prices"} <span className="ml-1">({changes.length})</span>
      </button>:<Link className="primary flex min-h-12 items-center justify-center gap-2" href={checklist}>
        {open.length===0?"Finish pricing":"Back to setup"} <CustomerIcon name="arrow" className="size-4"/>
      </Link>}
    </div>
  </div>;
}
