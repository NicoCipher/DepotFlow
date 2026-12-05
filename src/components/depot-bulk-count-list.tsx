"use client";
import Link from "next/link";
import { useActionState, useSyncExternalStore } from "react";
import { saveBulkDrinkCounts } from "@/app/businesses/[businessId]/drinks/count-list/actions";
import { parseSavedDrinkChoices } from "@/domain/depot-drink-draft";
import type { BulkDrinkCount } from "@/domain/depot-bulk-counts";
import { CustomerIcon } from "./customer-icon";

function watch(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("pageshow", notify);
  return () => { window.removeEventListener("storage", notify); window.removeEventListener("pageshow", notify); };
}
const loading = () => null;

export function DepotBulkCountList({ businessId, storageKey, results, catalogue }: {
  businessId: string; storageKey: string; results: BulkDrinkCount[]; catalogue: { id: string; name: string }[];
}) {
  const saved = useSyncExternalStore(watch, () => {
    try { return localStorage.getItem(storageKey) ?? ""; } catch { return ""; }
  }, loading);
  const [state, action, pending] = useActionState(saveBulkDrinkCounts, { message: "" });
  let choices: string[] = [];
  try { choices = parseSavedDrinkChoices(saved, catalogue.map(item => item.id)); } catch {}
  const chosen = new Set(choices);
  const rows = results.filter(r => r.fullCrates !== null || (r.ready && chosen.has(r.catalogueId)));
  const open = rows.filter(r => r.ready && r.fullCrates === null);
  const waiting = catalogue.filter(x => chosen.has(x.id) && !rows.some(r => r.catalogueId === x.id));
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="business" value={businessId} />
      {saved === null && <p className="text-sm" role="status">Loading saved drink choices…</p>}
      {rows.map((r) => {
        const label = catalogue.find(x => x.id === r.catalogueId)?.name ?? "Saved drink";
        return (
          <fieldset key={r.catalogueId} className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
            <legend className="px-2 text-lg font-bold">{label}</legend>
            <p className="text-sm text-[var(--review-muted)]">{r.pockets} bottles per crate</p>
            {r.fullCrates !== null ? (
              <div className="mt-2 flex items-start gap-2 text-sm">
                <CustomerIcon name={r.needsMappingReview ? "attention" : "check"} className="size-5 shrink-0" />
                <p>{r.fullCrates} full {r.fullCrates === 1 ? "crate" : "crates"} · {r.looseBottles} loose {r.looseBottles === 1 ? "bottle" : "bottles"} · {r.needsMappingReview ? "Packaging needs review" : "Saved"}</p>
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <input type="hidden" value={r.catalogueId} name="drink" />
                <div>
                  <label className="text-sm" htmlFor={`full-${r.catalogueId}`}>Full crates</label>
                  <input id={`full-${r.catalogueId}`} name={`full:${r.catalogueId}`} type="number" inputMode="numeric" min={0} max={2147483647} step={1} className="w-full" />
                </div>
                <div>
                  <label className="text-sm" htmlFor={`loose-${r.catalogueId}`}>Loose bottles</label>
                  <input id={`loose-${r.catalogueId}`} name={`loose:${r.catalogueId}`} type="number" inputMode="numeric" min={0} max={2147483647} step={1} className="w-full" />
                </div>
              </div>
            )}
          </fieldset>
        );
      })}
      {open.length > 0 && <>
        <p className="text-sm text-[var(--review-muted)]">Leave both spaces blank to count a drink later. Enter zero only after checking.</p>
        {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
        <button className="primary min-h-12 w-full" disabled={pending}>{pending ? "Saving…" : "Save drink counts"}</button>
      </>}
      {waiting.length > 0 && <details className="rounded-xl border border-[var(--rule)] p-3">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">{waiting.length} {waiting.length === 1 ? "drink needs" : "drinks need"} packaging confirmed</summary>
        <ul className="space-y-1 px-3 text-sm">{waiting.map(item => <li key={item.id}>{item.name}</li>)}</ul>
      </details>}
      {saved !== null && open.length === 0 && <p className="text-sm" role="status">{rows.length ?
        "Your counts are saved. Count shared empties separately, not against a drink here." :
        "No selected drinks here are ready to count yet."}</p>}
      {saved !== null && <Link href={`/businesses/${businessId}/drinks/catalogue`}
        className="depot-flow-control gap-2"><CustomerIcon name="bottle" className="size-4" /> Choose more drinks</Link>}
    </form>
  );
}
