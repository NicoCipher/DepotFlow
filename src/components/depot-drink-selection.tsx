"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { ProductImage } from "@/components/product-image";
import { SuccessToast } from "@/components/success-toast";
import type { PrepriceOpening } from "@/domain/depot-preprice";
import type { SetupAction } from "@/domain/depot-setup-next";
import { eligibleDrinkChoices, parseSavedDrinkChoices } from "@/domain/depot-drink-draft";

type Drink = { id: string; name: string; manufacturer: string | null; image: string | null };
type Draft = { ids: string[]; savedIds: string[]; reviewing: boolean; error: boolean };

export function DepotDrinkSelection({
  draftKey, base, name, catalogue, configuredIds, hasCrates, nextCount, preprice, initialQuery, initialReview,
}: {
  draftKey: string; base: string; name: string; catalogue: Drink[];
  configuredIds: (string | null)[]; hasCrates: boolean; nextCount: SetupAction | null; preprice: PrepriceOpening | null; initialQuery: string; initialReview: boolean;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [showSaveToast, setShowSaveToast] = useState(false);
  const reviewTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    function restore() {
      try {
        const savedIds = parseSavedDrinkChoices(localStorage.getItem(draftKey),
          eligibleDrinkChoices(catalogue.map(({ id }) => id), configuredIds));
        setDraft({ ids: savedIds, savedIds, reviewing: initialReview && savedIds.length > 0, error: false });
      } catch {
        setDraft({ ids: [], savedIds: [], reviewing: false, error: true });
      }
    }
    restore();
  }, [catalogue, configuredIds, draftKey, initialReview]);

  useEffect(() => {
    if (draft?.reviewing) reviewTitle.current?.focus();
  }, [draft?.reviewing]);

  const configured = new Set(configuredIds);
  const selected = new Set(draft?.ids);
  const picks = catalogue.filter((item) => selected.has(item.id) && !configured.has(item.id));
  const count = picks.length;
  const guidedHere = preprice && (preprice.step !== "drink" ||
    picks.some(item => item.id === preprice.catalogueId));
  const countAction = nextCount?.kind === "drinks" || (nextCount?.kind === "empties" && count === 0) ? nextCount : null;
  const saved = new Set(draft?.savedIds);
  const savedCount = catalogue.filter((item) => saved.has(item.id) && !configured.has(item.id)).length;
  const hasChanges = count !== savedCount || picks.some(({ id }) => !saved.has(id));
  const canReview = count > 0 && !hasChanges && !draft?.error;
  const countLabel = `${count} ${count === 1 ? "drink" : "drinks"} selected`;
  const setupHref = (id: string) => `${base}/drinks/add?catalogue=${id}`;
  const needle = query.trim().toLocaleLowerCase("en-NG");
  const visible = catalogue.filter((item) => !needle ||
    `${item.name} ${item.manufacturer ?? ""}`.toLocaleLowerCase("en-NG").includes(needle));

  function toggle(id: string) {
    setDraft((current) => {
      if (!current) return current;
      const ids = new Set(current.ids);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      return { ...current, ids: [...ids], error: false };
    });
  }

  function save() {
    if (!draft || !hasChanges) return;
    try {
      const ids = picks.map((item) => item.id);
      localStorage.setItem(draftKey, JSON.stringify(ids));
      setDraft({ ids, savedIds: ids, reviewing: true, error: false });
      setShowSaveToast(true);
    } catch {
      setDraft({ ...draft, error: true });
    }
  }

  return (
    <section className="depot-drink-picker mx-auto w-full max-w-4xl space-y-4 pb-4">
      <Link href={`${base}/drinks`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
      </Link>
      {draft?.reviewing ? (
        <>
          {showSaveToast && <SuccessToast message="Drink choices saved on this device." />}
          <header className="space-y-2">
            <p className="text-sm font-semibold text-[var(--review-muted)]">{name} · Depot setup</p>
            <h1 ref={reviewTitle} tabIndex={-1} className="text-3xl font-extrabold">Your selected drinks</h1>
            <p className="flex items-center gap-2 text-sm font-medium">
              <CustomerIcon name="check" className="size-5 shrink-0" />
              {countLabel} · Saved on this device
            </p>
          </header>
          <section aria-labelledby="drink-selection-next" className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <CustomerIcon name={countAction?.icon ?? (hasCrates && count ? "money" : count ? "attention" : "bottle")}
                className="mt-0.5 size-5 shrink-0" />
              <div className="space-y-1">
                {countAction && <p className="text-xs font-semibold text-[var(--review-muted)]">Next step</p>}
                <h2 id="drink-selection-next" className="font-bold">
                  {countAction?.label ?? (guidedHere ? preprice.step === "drink" ? "Goldberg is ready to count" :
                    "Continue opening setup from the checklist" : !count ? "No new drinks selected." : !hasCrates ? "Waiting for packaging confirmation" :
                    count === 1 ? "Check packaging and set the price" : "Choose a drink to set up")}
                </h2>
                <p className="text-sm leading-6 text-[var(--review-muted)]">
                  {countAction?.description ?? (guidedHere ?
                    "Your next action is on the setup checklist. Other drinks without verified packaging stay pending." : !count ? "You can add drinks whenever you’re ready." : !hasCrates ?
                    "Your choices are saved. DepotFlow needs to confirm the right packaging before you can continue." :
                    "Check the exact packaging for the drink before setting its selling price.")}
                </p>
              </div>
            </div>
            {countAction ? (
              <Link href={countAction.href} className="primary w-full gap-2 sm:w-auto">
                {countAction.label} <CustomerIcon name="arrow" className="size-4 shrink-0" />
              </Link>
            ) : !guidedHere && hasCrates && count === 1 ? (
              <Link href={setupHref(picks[0].id)} className="primary w-full gap-2 sm:w-auto">
                Set up {picks[0].name} <CustomerIcon name="arrow" className="size-4 shrink-0" />
              </Link>
            ) : null}
          </section>
          {count > 0 && (
            <details open={!guidedHere && !countAction && hasCrates && count > 1}
              className="rounded-xl border border-[var(--rule)] bg-[var(--surface)]">
              <summary className="min-h-11 cursor-pointer p-3 text-sm font-semibold">
                {!guidedHere && !countAction && hasCrates && count > 1 ? "Drinks to set up" : "Review choices"}
              </summary>
              <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] px-4">
                {picks.map((item) => <li key={item.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-1">
                  <strong className="min-w-0 break-words text-sm">{item.name}</strong>
                  {!guidedHere && hasCrates && (count > 1 || countAction) && <Link href={setupHref(item.id)}
                    className="depot-flow-control" aria-label={`Set up ${item.name}`}>
                    Set up <CustomerIcon name="chevron" className="size-4" />
                  </Link>}
                </li>)}
              </ul>
            </details>
          )}
          <button type="button" className="depot-flow-control -ml-3"
            onClick={() => {
              setShowSaveToast(false);
              setDraft({ ...draft, reviewing: false });
            }}><CustomerIcon name="edit" className="size-4" /> Edit choices</button>
        </>
      ) : (
        <>
          <header className="space-y-2">
            <p className="text-sm font-semibold text-[var(--review-muted)]">{name} · Depot setup</p>
            <h1 className="text-3xl font-extrabold sm:text-4xl">Choose the drinks you sell</h1>
            <p className="text-sm leading-6 text-[var(--review-muted)]">Pick what you sell. You can set prices and count stock later.</p>
          </header>
          {canReview && draft && (
            <button type="button" className="primary w-full gap-2 sm:w-auto" onClick={() => {
              setShowSaveToast(false);
              setDraft({ ...draft, reviewing: true });
            }}>
              Review saved choices <CustomerIcon name="arrow" className="size-4" />
            </button>
          )}
          <div>
            <label htmlFor="setup-drink-search" className="sr-only">Search drinks or breweries</label>
            <input id="setup-drink-search" type="search" maxLength={100} value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full" placeholder="Search drinks or breweries" />
          </div>
          <ul aria-label="DepotFlow drinks" className="grid gap-x-3 gap-y-2 md:grid-cols-2">
            {visible.map((item) => {
              const isConfigured = configured.has(item.id);
              const checked = selected.has(item.id);
              return (
                <li key={item.id}>
                  <label className="depot-drink-option min-h-20 items-center gap-3 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-2.5 has-checked:border-emerald-700 has-checked:bg-[var(--surface-soft)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-[input:enabled]:cursor-pointer">
                    <span aria-hidden="true" className="grid h-16 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-soft)] text-[var(--review-muted)]">
                      {item.image ? <ProductImage src={item.image} name={item.name} /> : <CustomerIcon name="bottle" className="size-6" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block break-words text-sm">{item.name}</strong>
                      {item.manufacturer && <span className="block text-xs text-[var(--review-muted)]">{item.manufacturer}</span>}
                    </span>
                    {isConfigured ?
                      <span className="flex shrink-0 items-center gap-1 text-xs"><CustomerIcon name="check" className="size-4" /> Already set up</span> :
                      <input type="checkbox" aria-label={`Select ${item.name}`} checked={checked}
                        disabled={!draft} onChange={() => toggle(item.id)} className="mr-2 size-5 shrink-0 accent-emerald-700" />}
                  </label>
                </li>
              );
            })}
          </ul>
          {visible.length === 0 && <p role="status" className="text-sm text-[var(--review-muted)]">No matching drinks. Try another name or brewery.</p>}
          <footer className="sticky bottom-0 space-y-2 border-t border-[var(--rule)] bg-[var(--background)] py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {draft?.error && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">Couldn’t access choices saved on this device. Check browser storage and try saving again.</p>}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p role="status" className="text-sm font-bold">{countLabel}</p>
                <p className="text-xs text-[var(--review-muted)]">
                  {canReview ? "Saved on this device." : "Save a draft on this device."}
                </p>
              </div>
              {!canReview && <button type="button" className="primary gap-2" disabled={!draft || !hasChanges}
                onClick={save}>Save choices <CustomerIcon name="arrow" className="size-4" /></button>}
            </div>
          </footer>
          {configuredIds.length > 0 && <Link href={`${base}/stock`} className="depot-flow-control -ml-3">Go to starting stock <CustomerIcon name="chevron" className="size-4" /></Link>}
        </>
      )}
    </section>
  );
}
