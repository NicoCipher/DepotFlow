"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RecordKind, RecordMethod, RecordRange } from "@/domain/records";

const types: { value: RecordKind; label: string }[] = [
  { value: "all", label: "All records" },
  { value: "sale", label: "Sales" },
  { value: "payment", label: "Payments" },
  { value: "empties", label: "Empties" },
  { value: "opening", label: "Opening balances" },
];
type Period = RecordRange | "yesterday" | "custom";

const pickerClass = "w-full min-w-0 !min-h-11 appearance-none !rounded-md !border-0 !bg-transparent !py-0 !pl-2 !pr-6 !text-sm font-semibold [text-align-last:right]";

function FilterField({ id, label, children }:{id:string;label:string;children:ReactNode}) {
  return <div className="flex min-w-0 items-center justify-between gap-2 py-0.5">
    <label htmlFor={id} className="!mb-0 shrink-0 pl-1 text-sm font-medium text-[var(--review-muted)]">{label}</label>
    <div className="relative min-w-0 flex-1">
      {children}
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[var(--review-muted)]">
        <path d="m6 9 6 6 6-6"/>
      </svg>
    </div>
  </div>;
}


export function RecordsFilterPanel({
  kind, method, range, from, to, query, customDates, path="/records", allowedKinds, showPaymentMethod=true, showYesterday=false,
}: {
  kind: RecordKind;
  method: RecordMethod;
  range: RecordRange | "yesterday";
  from: string;
  to: string;
  query: string;
  customDates: boolean;
  path?: string;
  allowedKinds?: readonly RecordKind[];
  showPaymentMethod?: boolean;
  showYesterday?: boolean;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  const [period, setPeriod] = useState<Period>(customDates ? "custom" : range);
  const advancedCount = Number(kind !== "all") + Number(method !== "all") +
    Number(customDates || range !== "30d");

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (root.current?.open && event.target instanceof Node && !root.current.contains(event.target))
        root.current.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && root.current?.open) {
        root.current.open = false;
        root.current.querySelector<HTMLElement>("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  return (
    <details ref={root} className="group relative shrink-0">
      <summary aria-label={advancedCount ? `Filter records, ${advancedCount} active filters` : "Filter records"}
        title="Filter records"
        className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-1 rounded-xl border border-stone-200 bg-white px-2 text-sm font-bold sm:px-3 text-emerald-950 shadow-sm transition hover:border-emerald-700 hover:bg-emerald-50 [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 7h16M7 12h10M10 17h4" />
          <circle cx="7" cy="7" r="2" fill="white" stroke="currentColor"/>
        </svg>
        {advancedCount > 0 && (
          <span className="grid size-5 place-items-center rounded-full bg-emerald-800 text-[11px] text-white" aria-hidden="true">{advancedCount}</span>
        )}
      </summary>
      <div className="absolute right-0 top-full z-50 mt-2 max-h-[min(65dvh,26rem)] w-[min(22rem,calc(100vw-3rem))] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-3 pb-3 pt-1.5 shadow-[0_18px_50px_rgba(12,46,32,.22)] sm:px-4 sm:pb-4">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h2 className="text-base font-extrabold">Filter records</h2>
          {advancedCount>0 && <Link href={query ? `${path}?${new URLSearchParams({q:query})}` : path}
            className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-semibold text-emerald-900 no-underline">Reset filters</Link>}
        </div>
        <form action={path} method="get" className="space-y-2.5">
          {query && <input type="hidden" name="q" value={query} />}
          <div className="divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
            <FilterField id="records-kind" label="Type">
              <select id="records-kind" name="kind" defaultValue={kind} className={pickerClass}>
                {types.filter(entry=>!allowedKinds||allowedKinds.includes(entry.value)).map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
              </select>
            </FilterField>
            <FilterField id="records-period" label="When">
              <select id="records-period" value={period} onChange={e=>setPeriod(e.target.value as Period)} className={pickerClass}>
                <option value="today">Today</option>
                {showYesterday && <option value="yesterday">Yesterday</option>}
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="all">All time</option>
                <option value="custom">Choose dates…</option>
              </select>
            </FilterField>
            {showPaymentMethod && <FilterField id="records-method" label="Payment">
              <select id="records-method" name="method" defaultValue={method} className={pickerClass}>
                <option value="all">Any method</option>
                <option value="cash">Cash</option>
                <option value="transfer">Bank transfer</option>
                <option value="pos">POS</option>
                <option value="not_recorded">Not recorded</option>
              </select>
            </FilterField>}
          </div>
          <input type="hidden" name="range" value={period === "custom" ? "30d" : period}/>
          {period === "custom" && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="records-from" className="mb-1.5 block text-sm font-semibold">From</label>
                <input id="records-from" name="from" type="date" defaultValue={customDates ? from : ""}
                  required className="min-h-12 min-w-0 w-full" />
              </div>
              <div>
                <label htmlFor="records-to" className="mb-1.5 block text-sm font-semibold">To</label>
                <input id="records-to" name="to" type="date" defaultValue={customDates ? to : ""}
                  required className="min-h-12 min-w-0 w-full" />
              </div>
            </div>
          )}
          <button type="submit" className="primary w-full !min-h-11 !py-1.5 text-sm">Apply filters</button>
        </form>
      </div>
    </details>
  );
}
