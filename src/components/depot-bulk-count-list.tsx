"use client";
import Link from "next/link";
import { useActionState, useState, useSyncExternalStore } from "react";
import { saveBulkDrinkCounts } from "@/app/businesses/[businessId]/drinks/count-list/actions";
import { parseSavedDrinkChoices } from "@/domain/depot-drink-draft";
import type { BulkDrinkCount } from "@/domain/depot-bulk-counts";
import { EditOpeningDrinkCount } from "./edit-opening-drink-count";
import { CustomerIcon } from "./customer-icon";

function watch(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("pageshow", notify);
  return () => { window.removeEventListener("storage", notify); window.removeEventListener("pageshow", notify); };
}
const loading = () => null;

export function DepotBulkCountList({ businessId, storageKey, sharedIds, results, catalogue, crateReviewPending = false }: {
  businessId: string; storageKey: string; crateReviewPending?: boolean; sharedIds?: string[]; results: BulkDrinkCount[]; catalogue: { id: string; name: string; crateLabel?: string }[];
}) {
  const local = useSyncExternalStore(watch, () => {
    try { return localStorage.getItem(storageKey) ?? ""; } catch { return ""; }
  }, loading);
  const saved = sharedIds ? JSON.stringify(sharedIds) : local;
  const [state, action, pending] = useActionState(saveBulkDrinkCounts, { message: "" });
  const [entries, setEntries] = useState<Record<string, string>>({});
  const field = (key: string) => ({
    value: entries[key] ?? "",
    // Editing a number or finishing the phone keyboard must not submit the list.
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") event.preventDefault();
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.currentTarget.value;
      setEntries(current => ({ ...current, [key]: value }));
    },
  });
  let choices: string[] = [];
  try { choices = parseSavedDrinkChoices(saved, catalogue.map(item => item.id)); } catch {}
  const chosen = new Set(choices);
  const rows = results.filter(r => r.looseBottles !== null || chosen.has(r.catalogueId));
  const open = rows.filter(r => r.looseBottles === null);
  const counted = rows.filter(r => r.looseBottles !== null);
  const savedCount = counted.length;
  const formId = `drink-counts-${businessId}`;
  const renderDrink = (r: BulkDrinkCount) => {
    const drink = catalogue.find(x => x.id === r.catalogueId);
    const label = drink?.name ?? "Saved drink";
    const pack = r.countPackKind === "carton_cans" ? "carton" : r.countPackKind === "pack_bottles" ? "pack" : "crate";
    const unit = r.countPackKind === "carton_cans" ? "can" : "bottle";
    return (
      <fieldset key={r.catalogueId} className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
        <legend className="px-2 text-lg font-bold">{label}</legend>
        <p className="text-sm text-[var(--review-muted)]">{drink?.crateLabel && <>{drink.crateLabel} · </>}{r.pockets === null ? "Count each bottle or can individually." : `${r.pockets} ${unit}s per ${pack}`}</p>
        {r.looseBottles !== null ? (
          <>
          <div className="mt-2 flex items-start gap-2 text-sm">
            <CustomerIcon name={r.needsMappingReview ? "attention" : "check"} className="size-5 shrink-0" />
            <p>{r.fullCrates === null ? `${r.looseBottles} counted · Saved` : <>{r.fullCrates} full {r.fullCrates === 1 ? pack : pack + "s"} · {r.looseBottles} loose {r.looseBottles === 1 ? unit : unit + "s"} · {r.needsMappingReview ? "Packaging needs review" : "Saved"}</>}</p>
          </div>
          <EditOpeningDrinkCount key={r.editRevision} row={r} label={label} businessId={businessId} pack={pack} unit={unit} />
          </>
        ) : r.pockets === null ? (
          <div className="mt-3">
            <input form={formId} type="hidden" value={r.catalogueId} name="drink" />
            <label className="text-sm" htmlFor={`loose-${r.catalogueId}`}>Total bottles or cans</label>
            <input form={formId} id={`loose-${r.catalogueId}`} name={`loose:${r.catalogueId}`} {...field(`loose:${r.catalogueId}`)} type="number" inputMode="numeric" min={0} max={2147483647} step={1} className="w-full" />
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <input form={formId} type="hidden" value={r.catalogueId} name="drink" />
            {r.countPackKind && <>
              <input form={formId} type="hidden" name={`packKind:${r.catalogueId}`} value={r.countPackKind} />
              <input form={formId} type="hidden" name={`packSize:${r.catalogueId}`} value={r.pockets} />
            </>}
            <div>
              <label className="text-sm" htmlFor={`full-${r.catalogueId}`}>Full {pack}s</label>
              <input form={formId} id={`full-${r.catalogueId}`} name={`full:${r.catalogueId}`} {...field(`full:${r.catalogueId}`)} type="number" inputMode="numeric" min={0} max={2147483647} step={1} className="w-full" />
            </div>
            <div>
              <label className="text-sm" htmlFor={`loose-${r.catalogueId}`}>Loose {unit}s</label>
              <input form={formId} id={`loose-${r.catalogueId}`} name={`loose:${r.catalogueId}`} {...field(`loose:${r.catalogueId}`)} type="number" inputMode="numeric" min={0} max={2147483647} step={1} className="w-full" />
            </div>
          </div>
        )}
      </fieldset>
    );
  };
  return (
    <div className="space-y-4">
      <form id={formId} action={action}>
        <input type="hidden" name="business" value={businessId} />
      </form>
      {saved === null && <p className="text-sm" role="status">Loading saved drink choices…</p>}
      {saved !== null && rows.length > 0 && <p className="text-sm font-semibold">{savedCount} of {rows.length} drinks counted</p>}
      {open.length > 0 && <section className="space-y-4" aria-label="Still to count">
        <h2 className="text-lg font-bold">Still to count <span className="text-sm text-[var(--review-muted)]">({open.length})</span></h2>
        {open.map(renderDrink)}
        <p className="text-sm text-[var(--review-muted)]">Leave a drink’s fields blank to count it later. Enter zero only after checking.</p>
        {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
        <button form={formId} className="primary min-h-12 w-full" disabled={pending}>{pending ? "Saving…" : "Save drink counts"}</button>
      </section>}
      {saved !== null && open.length === 0 && (rows.length > 0
        ? <section aria-label="Finish drink counts" className="grid gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
            <p className="text-sm font-semibold">Your drink counts are saved.</p>
            <p className="text-sm text-[var(--review-muted)]">Return to the setup checklist to see what’s next.</p>
            <Link href={`/businesses/${businessId}/drinks`} className={`${crateReviewPending ? "secondary" : "primary"} flex min-h-12 items-center justify-center gap-2`}>
              Finish drink counts <CustomerIcon name="arrow" className="size-4" />
            </Link>
          </section>
        : <p className="text-sm" role="status">Choose your drinks to start counting.</p>)}
      {counted.length > 0 && <section className="space-y-4" aria-label="Saved counts">
        <h2 className="text-lg font-bold">Saved counts <span className="text-sm text-[var(--review-muted)]">({counted.length})</span></h2>
        {counted.map(renderDrink)}
      </section>}
      {saved !== null && <Link href={`/businesses/${businessId}/drinks/catalogue`}
        className="depot-flow-control gap-2"><CustomerIcon name="bottle" className="size-4" /> Choose more drinks</Link>}
    </div>
  );
}
