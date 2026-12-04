"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { ProductImage } from "@/components/product-image";
import { SuccessToast } from "@/components/success-toast";

type Drink = { id: string; name: string; manufacturer: string | null; image: string | null };
type Draft = { ids: string[]; saved: boolean; error: boolean; hasSavedChoices: boolean };

export function DepotDrinkSelection({
  draftKey, base, name, catalogue, configuredIds, hasCrates, initialQuery,
}: {
  draftKey: string; base: string; name: string; catalogue: Drink[];
  configuredIds: (string | null)[]; hasCrates: boolean; initialQuery: string;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [savedToast, setSavedToast] = useState(0);
  const reviewTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    function restore() {
      try {
        const raw = localStorage.getItem(draftKey);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        setDraft({ ids: Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [],
          saved: false, error: false, hasSavedChoices: Array.isArray(parsed) && parsed.length > 0 });
      } catch {
        setDraft({ ids: [], saved: false, error: true, hasSavedChoices: false });
      }
    }
    restore();
  }, [draftKey]);

  useEffect(() => {
    if (draft?.saved) reviewTitle.current?.focus();
  }, [draft?.saved]);

  const configured = new Set(configuredIds);
  const selected = new Set(draft?.ids);
  const picks = catalogue.filter((item) => selected.has(item.id) && !configured.has(item.id));
  const count = picks.length;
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
    if (!draft) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(picks.map((item) => item.id)));
      setDraft({ ids: picks.map((item) => item.id), saved: true, error: false, hasSavedChoices: count > 0 });
      setSavedToast((n) => n + 1);
    } catch {
      setDraft({ ...draft, error: true });
    }
  }

  return (
    <section className="depot-drink-picker mx-auto w-full max-w-4xl space-y-4 pb-4">
      <Link href={`${base}/drinks`} className="quiet-link inline-flex items-center gap-2 text-sm font-semibold">
        <CustomerIcon name="return" className="size-4" /> Setup checklist
      </Link>
      {draft?.saved ? (
        <>
          <SuccessToast key={savedToast} message="Drink choices saved on this device." />
          <header className="space-y-2">
            <p className="text-sm font-semibold text-[var(--review-muted)]">{name} · Depot setup</p>
            <h1 ref={reviewTitle} tabIndex={-1} className="text-3xl font-extrabold">Your selected drinks</h1>
            <p className="text-sm text-[var(--review-muted)]">
              Choices are saved on this device. No stock, prices or sales changed.
            </p>
          </header>
          <ul className="divide-y divide-[var(--rule)] rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-4">
            {picks.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <strong>{item.name}</strong>
              {hasCrates ? <Link href={`${base}/drinks/add?catalogue=${item.id}`}
                className="quiet-link inline-flex items-center gap-2 text-sm" aria-label={`Set up ${item.name}`}>
                Set up <CustomerIcon name="chevron" className="size-4" />
              </Link> : <span className="text-sm text-[var(--review-muted)]">Price not set</span>}
            </li>)}
            {count === 0 && <li className="py-3 text-sm text-[var(--review-muted)]">No new drinks selected.</li>}
          </ul>
          {!hasCrates && count > 0 && <p className="flex items-start gap-2 text-sm text-[var(--review-muted)]">
            <CustomerIcon name="attention" className="size-5 shrink-0" />
            You can set prices once packaging is confirmed. There’s nothing to configure on this screen.
          </p>}
          <Link href={`${base}/drinks`} className="primary w-full gap-2 sm:w-auto">Back to setup <CustomerIcon name="arrow" className="size-4" /></Link>
          <button type="button" className="quiet-link ml-4 text-sm" onClick={() => setDraft({ ...draft, saved: false })}>Edit choices</button>
        </>
      ) : (
        <>
          <header className="space-y-2">
            <p className="text-sm font-semibold text-[var(--review-muted)]">{name} · Depot setup</p>
            <h1 className="text-3xl font-extrabold sm:text-4xl">Choose the drinks you sell</h1>
            <p className="text-sm leading-6 text-[var(--review-muted)]">Pick what you sell. You can set prices and count stock later.</p>
          </header>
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
                <p role="status" className="text-sm font-bold">{count} {count === 1 ? "drink" : "drinks"} selected</p>
                <p className="text-xs text-[var(--review-muted)]">Save a draft on this device.</p>
              </div>
              <button type="button" className="primary gap-2" disabled={!draft || (!count && !draft.hasSavedChoices)}
                onClick={save}>Save choices <CustomerIcon name="arrow" className="size-4" /></button>
            </div>
          </footer>
          {configuredIds.length > 0 && <Link href={`${base}/stock`} className="quiet-link inline-flex text-sm">Go to starting stock</Link>}
        </>
      )}
    </section>
  );
}
