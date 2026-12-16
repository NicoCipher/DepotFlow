"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import type { DepotCrateSellingPrice } from "@/domain/depot-crate-selling-prices";
import { needsRetailPriceReminder } from "@/domain/depot-retail-price-reminders";
import { formatNaira } from "@/domain/products";

const messages: Record<string, string> = {
  saved: "Selling price saved.",
  "reminder-added": "Reminder added to Home.",
  "reminder-removed": "Reminder removed from Home.",
  "reminder-failed": "Couldn’t update the Home reminder.",
  invalid: "Enter a positive whole naira amount in ₦50 steps.",
  stale: "This price changed while you were editing. Review the latest price before saving.",
  unknown: "Couldn’t confirm the change. Check the price below before trying again.",
};

type Props = {
  businessId: string; businessName: string; prices: DepotCrateSellingPrice[] | null;
  initialQuery: string; initialPending: boolean; status: string; unit?: "crate" | "bottle"; selectedProduct?: string;
  retailReminderIds?: string[] | null; retailPending?: boolean;
  reminderAction?: (businessId: string, productId: string, enabled: boolean, form: FormData) => Promise<void>;
  savePriceAction: (businessId: string, productId: string, form: FormData) => Promise<void>;
};

export function DepotSellingPricesView({ businessId, businessName, prices, initialQuery, initialPending, status, unit = "crate", selectedProduct = "", retailReminderIds = null, retailPending = false, reminderAction, savePriceAction }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [pending, setPending] = useState(initialPending);
  const searchRef = useRef<HTMLInputElement>(null);
  const search = query.trim();
  const base = `/businesses/${businessId}/prices/manage`;
  const bottle = unit === "bottle";
  const urlFor = (next: "crate" | "bottle") => {
    const params = new URLSearchParams();
    if (next === "bottle") params.set("unit", "bottle");
    if (search) params.set("q", search);
    if (selectedProduct) params.set("product", selectedProduct);
    return params.size ? base + "?" + params.toString() : base;
  };
  const needles = search.toLocaleLowerCase("en-NG").split(/\s+/).filter(Boolean);
  const needed = prices?.filter(p => p.needsFirstPrice).length ?? 0;
  const reminders = new Set(retailReminderIds ?? []);
  const matches = prices?.filter(p => (!selectedProduct || p.id === selectedProduct) && (!pending || p.needsFirstPrice) && (!retailPending || needsRetailPriceReminder(p.price, reminders.has(p.id))) && needles.every(needle =>
    [p.name, p.size].filter(Boolean).join(" ").toLocaleLowerCase("en-NG").includes(needle)));
  const filterClass = (selected: boolean) => "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold " +
    (selected ? "depot-identity-icon" : "text-[var(--review-muted)] hover:bg-[var(--surface-soft)]");

  return <main className="mx-auto w-full max-w-xl space-y-4 px-1 pb-10">
    <header>
      <Link href={`/businesses/${businessId}/stock`} className="depot-flow-control -ml-3 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
      </Link>
      <div className="mt-1 flex items-center gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="edit" className="size-5" /></span>
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold text-[var(--review-muted)]">{businessName}</p>
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Selling prices</h1>
        </div>
      </div>
      <nav aria-label="Selling price type" className="mt-3 flex flex-wrap gap-2">
        <Link href={urlFor("crate")} aria-current={!bottle ? "page" : undefined} className={filterClass(!bottle)}>Wholesale crate</Link>
        <Link href={urlFor("bottle")} aria-current={bottle ? "page" : undefined} className={filterClass(bottle)}>Retail bottle</Link>
      </nav>
      <p className="mt-2 text-sm text-[var(--review-muted)]">{bottle
        ? "Per bottle for Retail sales. Leave it unset for drinks you only sell at wholesale prices."
        : "Per crate. Bottle prices and purchase costs stay the same."}</p>
    </header>
    {Object.hasOwn(messages,status) && <p role={status === "saved" || status === "reminder-added" || status === "reminder-removed" ? "status" : "alert"}
      className={`border-l-2 px-3 py-2 text-sm font-semibold ${status === "saved" || status === "reminder-added" || status === "reminder-removed" ? "border-emerald-600" : "border-amber-600"}`}>{messages[status]}</p>}
    {prices === null ? <p role="status" className="border-t border-[var(--rule)] py-4 text-sm">Selling prices aren’t available right now.</p> : <>
      {retailPending && <Link className="quiet-link text-sm" href={base + "?unit=bottle"}>Show all drinks</Link>}
      {selectedProduct ? <Link className="quiet-link text-sm" href={bottle ? base + "?unit=bottle" : base}>Show all drinks</Link>
      : <section className="space-y-2" aria-label="Search and filter drink prices">
        <div role="search" aria-label="Find a drink" className="flex items-center gap-1 border-b border-[var(--rule)] focus-within:border-[#307456]">
          <label htmlFor="selling-price-filter" className="sr-only">Find a drink</label>
          <input ref={searchRef} id="selling-price-filter" type="text" inputMode="search" autoComplete="off" value={query} maxLength={80}
            className="min-h-11 min-w-0 flex-1 rounded-none! border-0! bg-transparent! px-1! text-base outline-none!"
            placeholder="Find a drink" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{ if (e.key==="Escape" && query) setQuery(""); }} />
          <button type="button" aria-label={query ? "Clear drink search" : "Focus drink search"}
            className="depot-flow-control min-h-11 min-w-11 shrink-0 justify-center"
            onClick={()=>{ if(query) setQuery(""); searchRef.current?.focus(); }}>
            {query ? <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
              : <CustomerIcon name="search" className="size-5" />}
          </button>
        </div>
        {!bottle && <div role="group" aria-label="Drink price filters" className="flex flex-wrap gap-1">
          <button type="button" aria-pressed={!pending} className={filterClass(!pending)} onClick={()=>setPending(false)}>All drinks</button>
          <button type="button" aria-pressed={pending} className={filterClass(pending)} onClick={()=>setPending(true)}>
            <CustomerIcon name="attention" className="size-4" /> Needs price <span className="tabular-nums">{needed}</span>
          </button>
        </div>}
      </section>}

      {matches?.length ? <ul aria-label={bottle ? "Retail bottle selling prices" : "Crate selling prices"} className="divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
        {matches.map(p=>{
          const name = [p.name,p.size].filter(Boolean).join(" ");
          return <li key={p.id}>
            <details className="group" open={(selectedProduct || pending || retailPending || (bottle && Boolean(search))) && matches.length===1 ? true : undefined}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-1 py-2 [&::-webkit-details-marker]:hidden">
                <CustomerIcon name="crate" className="size-5 shrink-0 text-[var(--review-muted)]" />
                <span className="min-w-0 flex-1 break-words text-sm font-semibold sm:text-base">{name}</span>
                <span className="shrink-0 text-right text-sm font-bold tabular-nums">
                  {p.price===null || p.needsFirstPrice ? <span className="font-semibold text-[#985313] dark:text-[#f4bf76]">Not set</span> : formatNaira(p.price)}
                </span>
                <CustomerIcon name="chevron" className="size-4 shrink-0 text-[var(--review-muted)] group-open:rotate-90" />
              </summary>
              <form action={savePriceAction.bind(null,businessId,p.id)} className="mb-2 grid gap-2 rounded-xl bg-[var(--surface-soft)] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <input type="hidden" name="expectedPrice" value={p.price ?? ""} />
                <input type="hidden" name="revision" value={p.revision ?? ""} />
                <input type="hidden" name="q" value={search} />
                {selectedProduct && <input type="hidden" name="product" value={p.id} />}
                {retailPending && <input type="hidden" name="retailPending" value="1" />}
                {pending && <input type="hidden" name="pending" value="1" />}
                <label className="m-0 min-w-0 text-sm font-semibold">
                  {bottle ? "New retail bottle price (₦)" : "New crate price (₦)"}<span className="sr-only"> for {name}</span>
                  <input className="mt-1 block min-h-11 w-full tabular-nums" name="price" inputMode="numeric"
                    pattern="[1-9][0-9]{0,9}" maxLength={10} required />
                </label>
                <button type="submit" className="primary min-h-11 w-full sm:w-auto">Save price</button>
              </form>
              {bottle && retailReminderIds !== null && reminderAction && (p.price === null || p.price === 0) && (
                <form action={reminderAction.bind(null,businessId,p.id,!reminders.has(p.id))} className="px-3 pb-3">
                  {selectedProduct && <input type="hidden" name="product" value={p.id} />}
                  {retailPending && <input type="hidden" name="retailPending" value="1" />}
                  <button type="submit" className="quiet-link min-h-11 text-sm">
                    {reminders.has(p.id) ? "Remove Home reminder" : "Remind me on Home"}
                  </button>
                </form>
              )}
            </details>
          </li>;
        })}
      </ul> : <p role="status" className="border-y border-[var(--rule)] px-1 py-5 text-sm text-[var(--review-muted)]">
        {retailPending && retailReminderIds === null ? "Couldn’t load Home reminders." : retailPending && !search ? "No bottle prices need attention." : selectedProduct ? "This drink is not available to price here." : search ? "No drinks match that search." : pending ? "All caught up. No drinks need a first selling price." : bottle ? "No active drinks are ready to price." : "No returnable crate drinks are ready to price."}
      </p>}
    </>}
  </main>;
}
