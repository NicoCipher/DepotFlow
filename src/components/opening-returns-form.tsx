"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { saveOpeningReturns } from "@/app/businesses/[businessId]/drinks/opening-empties/actions";
import { CustomerIcon } from "./customer-icon";
import { OPENING_BREWERIES, openingBreweryCodes, type OpeningBrewery } from "@/domain/opening-brewery-empties";
import { parseReturnQuantity, summarizeReturns, type OpeningReturns, type ReturnCounts, type ReturnKind } from "@/domain/opening-returns";

type Draft = Partial<Record<OpeningBrewery, Record<string, string>>>;
const groups: [ReturnKind, string, string][] = [
  ["crate", "Extra crates", "Count each bare or partly filled crate once. Don’t include the complete returns above."],
  ["bottle", "Extra bottles", "Count loose bottles and bottles in partly filled crates by drink, including the size shown. Don’t include bottles from complete returns."],
];

export function OpeningReturnsForm({businessId, initial, checklist}: {businessId: string; initial: OpeningReturns; checklist: string}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [brewery, setBrewery] = useState<OpeningBrewery>(() => openingBreweryCodes.find(b => !initial.counts[b]) ?? "NB");
  const [draft, setDraft] = useState<Draft>({});
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();
  const counts = snapshot.counts[brewery];
  const completeKey = `complete:${brewery.toLowerCase()}`;
  const rows = draft[brewery] ?? {
    ...Object.fromEntries(Object.entries(counts ?? {}).map(([k,n]) => [k,String(n)])),
    [completeKey]: counts ? String(counts[completeKey] ?? 0) : "",
  };
  const add = (key: string) => {setDraft(d => ({...d, [brewery]: {...rows,[key]:""}})); setSaved(false);};
  function save(noReturns = false) {
    setMessage(""); setSaved(false);
    const all: ReturnCounts = {...snapshot.counts};
    const work = noReturns ? {[brewery]: {}} : draft[brewery] ? {[brewery]: draft[brewery]} : {};
    if (Object.keys(work).length === 0) return;
    for (const [b, items] of Object.entries(work)) {
      if (!noReturns && parseReturnQuantity(items[completeKey] ?? "") === null) {
        setMessage("Enter the number of complete crates. Use 0 if there are none.");return;
      }
      const entries: Record<string, number> = {};
      for (const [key, text] of Object.entries(items)) {
        const n = parseReturnQuantity(text);
        if (n === null) {setMessage(`Enter a whole number or remove the unfinished row for ${OPENING_BREWERIES[b as OpeningBrewery]}.`);return;}
        if (n > 0) entries[key] = n;
      }
      all[b as OpeningBrewery] = entries;
    }
    startTransition(async () => {
      const result = await saveOpeningReturns(businessId, snapshot.version, snapshot.revision, all);
      if (!result.ok) {setStale("stale" in result && result.stale === true);setMessage(result.message);return;}
      setSnapshot(result.snapshot);setDraft(d => {const remaining = {...d}; delete remaining[brewery]; return remaining;});setSaved(true);
    });
  }
  const total = summarizeReturns({[brewery]: Object.fromEntries(
    Object.entries(rows).map(([k,v]) => [k, parseReturnQuantity(v) ?? 0]))});
  const dirty = Object.keys(draft).length > 0;
  const complete = openingBreweryCodes.every(b => !!snapshot.counts[b]);
  const card = "space-y-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4";
  return (
    <div className="space-y-4">
      {snapshot.legacyNeedsRecount && <p className={card}>Earlier totals are kept for reference. Count again here so complete returns aren’t confused with extra crates.</p>}
      <fieldset disabled={pending} className="space-y-4">
        <label className="block space-y-1">
          <span className="text-sm font-bold">Brewery</span>
          <select aria-label="Brewery" value={brewery} onChange={e => {setBrewery(e.target.value as OpeningBrewery);setMessage("");setSaved(false);}} className="w-full">
            {openingBreweryCodes.map(b => <option key={b} value={b}>{OPENING_BREWERIES[b]}{draft[b] ? " · Unsaved" : snapshot.counts[b] ? " · Saved" : " · Not counted"}</option>)}
          </select>
        </label>
        <section aria-label="Complete returns" className={card}>
          <h2 className="flex items-center gap-2 font-extrabold"><CustomerIcon name="crate" className="size-5" /> Complete returns</h2>
          <p className="text-sm text-[var(--review-muted)]">Count crates with all their empty bottles together for this brewery. No need to choose the drink.</p>
          <label className="flex items-center justify-between gap-2 text-sm font-semibold">
            Complete crates
            <input aria-label="Complete crates" type="text" inputMode="numeric" autoComplete="off" maxLength={9}
              value={rows[completeKey]} placeholder="0"
              onChange={e=>{setDraft(d=>({...d,[brewery]:{...rows,[completeKey]:e.target.value}}));setSaved(false);}}
              className="w-24 text-right" />
          </label>
        </section>
        {groups.map(([kind,label,hint]) => {
          const options = snapshot.options.filter(o => o.kind === kind && o.brewery === brewery);
          return <section key={kind} aria-label={label} className={card}>
            <h2 className="flex items-center gap-2 font-extrabold"><CustomerIcon name={kind === "bottle" ? "bottle" : "crate"} className="size-5" />{label}</h2>
            <p className="text-sm text-[var(--review-muted)]">{hint}</p>
            {options.filter(o => Object.hasOwn(rows,o.key)).map(o => <div key={o.key} className="flex items-center gap-2">
              <label className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm font-semibold">
                {o.label}
                <input aria-label={o.label} type="text" inputMode="numeric" autoComplete="off" maxLength={9} value={rows[o.key]}
                  onChange={e => {setDraft(d => ({...d,[brewery]:{...rows,[o.key]:e.target.value}}));setSaved(false);}} className="w-24 text-right" />
              </label>
              <button type="button" aria-label={`Remove ${o.label}`} className="depot-flow-control min-h-11 px-2"
                onClick={() => {const rest={...rows};delete rest[o.key];setDraft(d=>({...d,[brewery]:rest}));setSaved(false);}}>Remove</button>
            </div>)}
            {options.some(o => !Object.hasOwn(rows,o.key)) && <select aria-label={`Add ${label.toLowerCase()}`} value="" className="w-full"
              onChange={e=>{if(e.target.value)add(e.target.value);}}>
              <option value="">{kind==="crate"?"Add an extra crate":"Add an empty bottle type"}</option>
              {options.filter(o => !Object.hasOwn(rows,o.key)).map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
            </select>}
          </section>;
        })}
        <p className="text-sm font-semibold">{total.complete} complete returns · {total.crate} extra crates · {total.bottle} extra bottles</p>
        <p className="text-sm text-[var(--review-muted)]">Don’t combine incomplete crates or unlike bottles. Only count a crate as complete if its bottles belong together. If you can’t identify a crate or bottle here, leave the brewery unfinished rather than counting it under another type.</p>
        {draft[brewery]
          ? <button type="button" className="primary w-full" disabled={stale} onClick={()=>save()}>{pending?"Saving…":"Save count"}</button>
          : !counts && <button type="button" className="depot-flow-control w-full justify-center" disabled={stale} onClick={()=>save(true)}>I checked: none here</button>}
      </fieldset>
      {message && <p role="alert" className="text-sm font-semibold">{message}</p>}
      {saved && !draft[brewery] && <p role="status" className="text-sm font-semibold">Return counts saved.</p>}
      {complete && !dirty && <Link href={checklist} className="primary flex min-h-12 items-center justify-center gap-2">Finish <CustomerIcon name="arrow" className="size-4" /></Link>}
    </div>
  );
}
