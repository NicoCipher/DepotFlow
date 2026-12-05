"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { saveOpeningPrice } from "@/app/businesses/[businessId]/drinks/opening-prices/actions";
import { openingPricePackLabel, type OpeningPriceDrafts, type OpeningPriceRow } from "@/domain/depot-opening-prices";
import { CustomerIcon } from "./customer-icon";

const money = new Intl.NumberFormat("en-NG", { style:"currency",currency:"NGN",maximumFractionDigits:0 });
const completed = (r:OpeningPriceRow) => !!r.selling && !r.basisChanged && !r.needsReview && !!r.units;
export function OpeningPricesForm({businessId,initial,checklist}:{businessId:string;initial:OpeningPriceDrafts;checklist:string}) {
  const [data,setData]=useState(initial);
  const [active,setActive]=useState<string|null>(null);
  const [notice,setNotice]=useState("");
  const done=data.rows.filter(completed);
  const open=data.rows.filter(r=>!completed(r));
  function row(r:OpeningPriceRow) {
    const kind=r.kind && openingPricePackLabel(r.kind);
    const available=!!r.units && !!kind && !r.needsReview;
    return <article key={r.id} className="space-y-2 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-bold">{r.name}</h3>
          <p className="text-sm text-[var(--review-muted)]">{available && kind
            ? `${r.units} ${kind.unit}s per ${kind.pack}` : "Pack size needs confirmation"}</p>
          {completed(r)&&kind&&<p className="mt-1 text-sm font-semibold">{money.format(r.selling!)} per {kind.pack}{r.loose ? ` · ${money.format(r.loose)} per ${kind.unit}` : ""}</p>}
        </div>
        {available&&<button type="button" className="depot-flow-control shrink-0" disabled={active!==null&&active!==r.id}
          aria-expanded={active===r.id} aria-label={`${active===r.id?"Hide prices":completed(r)?"Edit prices":"Set prices"} for ${r.name}`}
          onClick={()=>{setActive(active===r.id?null:r.id);setNotice("");}}>
          {active===r.id?"Hide":completed(r)?"Edit":"Set price"}
        </button>}
      </div>
      {active===r.id&&available&&<PriceFields key={r.revision??r.id} businessId={businessId} row={r}
        selection={data.selectionRevision} onSaved={d=>{setData(d);setActive(null);setNotice(`Prices saved for ${r.name}.`);}}/>}
    </article>;
  }
  return <div className="space-y-4">
    <p className="font-semibold" role="status">{notice || `${done.length} of ${data.rows.length} drinks priced`}</p>
    {open.length>0&&<section aria-label="Still to price" className="space-y-2">
      <h2 className="font-extrabold">Still to price <span className="text-sm text-[var(--review-muted)]">({open.length})</span></h2>
      {open.map(row)}
    </section>}
    {done.length>0&&<section aria-label="Saved prices" className="space-y-2">
      <h2 className="font-extrabold">Saved prices <span className="text-sm text-[var(--review-muted)]">({done.length})</span></h2>
      {done.map(row)}
    </section>}
    {active===null&&<Link className="primary flex min-h-12 items-center justify-center gap-2" href={checklist}>
      {open.length===0?"Finish pricing":"Back to setup"} <CustomerIcon name="arrow" className="size-4"/>
    </Link>}
  </div>;
}

function PriceFields({businessId,row,selection,onSaved}:{businessId:string;row:OpeningPriceRow;selection:string;onSaved:(d:OpeningPriceDrafts)=>void}) {
  const [fields,setFields]=useState({
    cost:row.basisChanged?"":String(row.cost??""),selling:row.basisChanged?"":String(row.selling??""),loose:row.basisChanged?"":String(row.loose??""),
  });
  const [message,setMessage]=useState("");
  const [pending,startTransition]=useTransition();
  if (!row.kind || !row.units) return null;
  const kind=row.kind,units=row.units,{pack,unit}=openingPricePackLabel(row.kind);
  const inputs=[["cost",`Cost per ${pack}`],["selling",`Selling price per ${pack}`],["loose",`Selling price per ${unit}`]] as const;
  return <fieldset className="grid gap-3 border-t border-[var(--rule)] pt-3" disabled={pending}>
    {row.basisChanged&&<p className="text-sm">The pack changed. Enter fresh prices rather than reusing the old ones.</p>}
    {inputs.map(([key,label])=><label key={key} className="grid gap-1 text-sm font-semibold">
      <span>{label} {key!=="selling"&&<span className="text-xs font-normal text-[var(--review-muted)]">{key==="cost"?"(optional)":"(if sold loose)"}</span>}</span>
      <span className="flex items-center gap-2"><span aria-hidden="true">₦</span>
        <input aria-label={label} type="text" inputMode="numeric" maxLength={10} autoComplete="off"
          className="w-full" value={fields[key]} onChange={e=>setFields(f=>({...f,[key]:e.target.value}))}/>
      </span>
    </label>)}
    {(Number(fields.cost)>0&&Number(fields.selling)>0&&Number(fields.cost)>Number(fields.selling))&&
      <p role="status" className="text-sm">The selling price is below cost. Check both amounts before saving.</p>}
    {message&&<p role="alert" className="text-sm font-semibold">{message}</p>}
    <button type="button" className="primary min-h-12 w-full" onClick={()=>{
      setMessage("");
      startTransition(async()=>{
        const r=await saveOpeningPrice(businessId,selection,{id:row.id,revision:row.revision,kind,units,...fields});
        if(r.ok) onSaved(r.data); else setMessage(r.message);
      });
    }}>{pending?"Saving…":"Save prices"}</button>
  </fieldset>;
}
