"use client";

import { useId, useState, type FormEvent } from "react";
import { CustomerIcon } from "./customer-icon";
import type { ReceiptRow } from "@/domain/deposit-return-receipts";
import { planReturnReceiptMatches, previewReturnPlan, readReturnCounts, type ReturnCounts } from "@/domain/guided-deposit-return";

const money = (amount:number) => `₦${amount.toLocaleString("en-NG")}`;
const saleLabel = (row:ReceiptRow) => new Intl.DateTimeFormat("en-NG", {
  day:"numeric",month:"short",year:"numeric",timeZone:"UTC",
}).format(new Date(`${row.saleDate}T12:00:00Z`))+` · Sale ${row.saleId.slice(-8).toUpperCase()}`;
const quantity = (count:number,singular:string) => `${count} ${singular}${count===1?"":"s"}`;
const pieces = (crates:number,bottles:number) => [crates?quantity(crates,"crate"):null,bottles?quantity(bottles,"bottle"):null].filter(Boolean).join(" and ");

export function GuidedDepositReturn({ rows, moreReceipts }: {rows:ReceiptRow[];moreReceipts:boolean}) {
  const id=useId();
  const [crates,setCrates]=useState("");
  const [bottles,setBottles]=useState("");
  const [counts,setCounts]=useState<ReturnCounts|null>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [error,setError]=useState("");
  const matches=counts?planReturnReceiptMatches(rows,counts):[];
  const selectedPlan=selected?matches.find(x=>x.key===selected):undefined;
  const row=selectedPlan?.row;
  const preview=selectedPlan?previewReturnPlan(selectedPlan):null;
  const reset=()=>{setCounts(null);setSelected(null);setError("");};
  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input=readReturnCounts(crates,bottles);
    if ("error" in input) { setError(input.error); return; }
    const fitting=planReturnReceiptMatches(rows,input);
    setCounts(input);setError("");setSelected(fitting.length===1&&!moreReceipts?fitting[0].key:null);
  }
  if (!rows.some(x=>x.cratesStillOwed>0||x.bottlesStillOwed>0))
    return <p className="rounded-2xl border border-[var(--rule)] p-4 text-sm">No outstanding empties on these receipts.</p>;
  return <section aria-labelledby={id+"-heading"} className="space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-5">
    <div className="flex items-start gap-3">
      <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="return" className="size-5"/></span>
      <div>
        <h2 id={id+"-heading"} className="text-lg font-extrabold">What came back?</h2>
        <p className="text-sm text-[var(--review-muted)]">Count the empty crates and bottles that came back today.</p>
      </div>
    </div>
    <form onSubmit={review} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm font-bold">Empty crates
          <input className="min-h-12 min-w-0 w-full rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 text-base" inputMode="numeric" maxLength={9} placeholder="0" value={crates} onChange={e=>{setCrates(e.target.value);reset();}}/>
        </label>
        <label className="grid gap-1 text-sm font-bold">Empty bottles
          <input className="min-h-12 min-w-0 w-full rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 text-base" inputMode="numeric" maxLength={9} placeholder="0" value={bottles} onChange={e=>{setBottles(e.target.value);reset();}}/>
        </label>
      </div>
      {error&&<p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
      <button className="primary w-full min-h-12" type="submit">Review return</button>
    </form>
    {counts&&matches.length===0&&<p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
      No receipt on this page fits those counts. Check the quantities or look for the original receipt. Nothing has been recorded.
    </p>}
    {counts&&matches.length>0&&!row&&<fieldset className="space-y-2">
      <legend className="font-extrabold">Which receipt matches these empties?</legend>
      {moreReceipts&&<p className="text-sm text-[var(--review-muted)]">Other receipts may be on another page. Check the sale reference.</p>}
      {matches.map(x=><label key={x.key} className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--rule)] p-3">
        <input type="radio" name={id+"-receipt"} className="size-4 shrink-0" onChange={()=>setSelected(x.key)}/>
        <span className="min-w-0">
          <strong className="block break-words text-sm">{x.row.productName} · {x.parts.length===1
            ? `${money(x.row.unitAmount)} original deposit` : "Crate and bottles on one sale"}</strong>
          <span className="block text-xs text-[var(--review-muted)]">{saleLabel(x.row)} · {pieces(
            x.parts.reduce((n,p)=>n+p.row.cratesStillOwed,0),x.parts.reduce((n,p)=>n+p.row.bottlesStillOwed,0))} owed</span>
        </span>
      </label>)}
    </fieldset>}
    {row&&selectedPlan&&counts&&preview&&<div role="status" className="space-y-2 rounded-xl bg-[var(--surface-soft)] p-3">
      <p className="text-xs font-bold uppercase text-[var(--review-muted)]">Return preview</p>
      <p className="font-extrabold">{row.productName} · {saleLabel(row)}</p>
      <p className="text-sm">Check that the physical empties match this receipt.</p>
      {selectedPlan.parts.length>1&&<p className="text-xs text-[var(--review-muted)]">
        Original rates: {money(selectedPlan.parts[0].row.unitAmount)} per bare crate · {money(selectedPlan.parts[1].row.unitAmount)} per bottle.
      </p>}
      {preview.cratesStillOwed||preview.bottlesStillOwed
        ? <p className="text-sm font-bold">{pieces(preview.cratesStillOwed,preview.bottlesStillOwed)} would still be owed.</p>
        : <p className="text-sm font-bold">This return would complete the matching empties.</p>}
      {preview.additionalCredit>0
        ? <p className="text-sm text-emerald-900">Refund credit after recording: {money(preview.additionalCredit)}.</p>
        : <p className="text-sm text-amber-900">Refund stays on hold until the set is complete.</p>}
      {matches.length>1&&<button type="button" className="depot-flow-control text-sm" onClick={()=>setSelected(null)}>Choose a different sale</button>}
      <p className="text-xs font-semibold text-[var(--review-muted)]">Preview only. Nothing has been recorded or paid.</p>
    </div>}
  </section>;
}
