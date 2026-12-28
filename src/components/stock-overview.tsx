"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { breweries, breweryLabels, type BreweryCounts } from "@/domain/brewery-surplus-empty-stock";
import { isMeasuredDepotLowStock } from "@/domain/depot-low-stock-attention";
import { splitBottles } from "@/domain/quantity";
import { ProductImage } from "@/components/product-image";
import { CustomerIcon } from "@/components/customer-icon";

type Drink = { purchaseOnly?: boolean; id: string; name: string; size?: string | null; image: string | null; stock: number | null; units: number; returnable: boolean; receive?: string; count?: string; price?: string };
export type StockCount = { id: string; name: string; detail?: string | null; quantity: number };
type Filter = "all" | "available" | "empty" | "uncounted" | "low";
type View = "drinks" | "empties";

const number = (n: number) => n.toLocaleString("en-NG");
const measured = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;
const labelled = (n: number, label: string) => `${number(n)} ${label}${n === 1 ? "" : "s"}`;
const chip = "min-h-11 shrink-0 rounded-lg px-2 text-xs sm:px-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700";

const lowStockDrink = (d: Drink) => !d.purchaseOnly && d.returnable && isMeasuredDepotLowStock(d.stock, d.units);

function DrinkQuantity({ drink: d }: { drink: Drink }) {
  if (!measured(d.stock)) return <span className="text-xs font-semibold text-amber-800">Not counted</span>;
  if (d.stock === 0) return <span className="text-xs font-semibold text-[var(--review-muted)]">Out of stock</span>;
  if (!Number.isSafeInteger(d.units) || d.units < 1)
    return <span className="text-sm font-bold tabular-nums">{labelled(d.stock,"unit")}</span>;
  const { crates, bottles } = splitBottles(d.stock, d.units);
  if (!crates || (!d.returnable && d.units === 1))
    return <span className="text-sm font-bold tabular-nums">{labelled(d.stock,d.returnable ? "bottle" : "unit")}</span>;
  return <>
    <span className="block text-sm font-bold tabular-nums">{labelled(crates,d.returnable ? "crate" : "pack")}</span>
    {bottles > 0 && <span className="block text-xs tabular-nums text-[var(--review-muted)]">+ {labelled(bottles,d.returnable ? "bottle" : "unit")}</span>}
  </>;
}

function Register({ rows, empty, unit }: { rows: StockCount[] | null; empty: string; unit: string }) {
  if (!rows) return <p className="px-4 pb-3 text-sm text-[var(--review-muted)]">Count unavailable. Refresh to try again.</p>;
  if (!rows.length) return <p className="px-4 pb-3 text-sm text-[var(--review-muted)]">{empty}</p>;
  return <ul className="divide-y divide-[var(--rule)] px-4">
    {rows.map(row => <li key={row.id} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
      <span className="min-w-0 break-words">{row.name}{row.detail && <small className="block text-[var(--review-muted)]">{row.detail}</small>}</span>
      <strong className="shrink-0 tabular-nums" aria-label={`${row.quantity} ${unit}`}>{number(row.quantity)}</strong>
    </li>)}
  </ul>;
}

const disclosure = "group border-t border-[var(--rule)]";
const summary = "flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-700 [&::-webkit-details-marker]:hidden";
function CountDisclosure({title, count, rows, empty, unit}: {title: string; count: number | null; rows: StockCount[] | null; empty: string; unit: string}) {
  return <details className={disclosure}>
    <summary className={summary}>
      <span>{title}</span><span className="inline-flex shrink-0 items-center gap-2 tabular-nums">
        {count === null ? <span aria-label="Count unavailable">—</span> : number(count)}
        <CustomerIcon name="chevron" className="size-3.5 rotate-90 text-[var(--review-muted)] transition-transform group-open:-rotate-90" />
      </span>
    </summary>
    <Register rows={rows} empty={empty} unit={unit} />
  </details>;
}

export function StockOverview({ name, drinks, drinkCount, complete, crates, bottles, actions, emptiesLink, children, purchasesEnabled = true, depotLowStock }: {
  name: string; drinks: Drink[]; drinkCount: number; complete?: BreweryCounts | null;
  crates: StockCount[] | null; bottles: StockCount[] | null; actions: ReactNode;
  emptiesLink?: string; children?: ReactNode; purchasesEnabled?: boolean; depotLowStock?: "low" | "all";
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>(depotLowStock ?? "all");
  const [view, setView] = useState<View>("drinks");
  const tokens = search.trim().toLocaleLowerCase("en-NG").split(/\s+/).filter(Boolean);
  const canFilter = drinks.length > 0;
  const isPaged = drinkCount > drinks.length;
  const shownDrinks = drinks.filter(d => {
    const haystack = `${d.name} ${d.size ?? ""}`.toLocaleLowerCase("en-NG");
    return tokens.every(token => haystack.includes(token))
      && (filter === "all" || (filter === "uncounted" && !measured(d.stock))
      || (filter === "available" && measured(d.stock) && d.stock > 0)
      || (filter === "empty" && d.stock === 0)
      || (filter === "low" && lowStockDrink(d)));
  });
  const completeTotal = complete ? breweries.reduce((n, code) => n + (complete[code] ?? 0), 0) : null;
  const bottleTotal = bottles ? bottles.reduce((n, row) => n + row.quantity, 0) : null;
  const crateTotal = crates ? crates.reduce((n, row) => n + row.quantity, 0) : null;
  const filtered = tokens.length > 0 || filter !== "all";
  const filters: [Filter, string][] = [["all","All"],["available","In stock"],["empty","Out of stock"],["uncounted","Not counted"]];
  if (depotLowStock) filters.splice(1, 0, ["low","Low stock"]);
  const switchClass = "flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700";
  return <section className="mx-auto w-full min-w-0 max-w-6xl space-y-3 pb-8 sm:space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0"><p className="truncate text-xs font-semibold text-[var(--review-muted)]">{name}</p><h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">Current stock</h1></div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </header>
    <nav aria-label="Stock views" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-soft)] p-1 lg:hidden">
      {(["drinks","empties"] as const).map(section => <button key={section} type="button" aria-pressed={view === section}
        aria-controls={`stock-${section}`} onClick={() => setView(section)}
        className={`${switchClass} ${view === section ? "bg-[var(--surface)] text-emerald-900 shadow-sm" : "text-[var(--review-muted)]"}`}>
        <CustomerIcon name={section === "drinks" ? "bottle" : "crate"} className="size-4 shrink-0" />
        <span>{section === "drinks" ? "Drinks" : "Empties"}</span>
        {section === "drinks" ? <small className="text-xs tabular-nums">{number(drinkCount)}<span className="sr-only"> types</span></small>
          : completeTotal !== null && <small className="text-xs tabular-nums">{number(completeTotal)}<span className="sr-only"> complete sets</span></small>}
      </button>)}
    </nav>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
      <section id="stock-drinks" className={`${view === "drinks" ? "block" : "hidden lg:block"} min-w-0 rounded-2xl border border-[var(--rule)] bg-[var(--surface)]`} aria-labelledby="stock-drinks-title">
        <header className="sr-only lg:not-sr-only lg:flex lg:items-center lg:justify-between lg:border-b lg:border-[var(--rule)] lg:px-4 lg:py-3">
          <h2 id="stock-drinks-title" className="font-extrabold">Drinks</h2>
          <span className="text-xs text-[var(--review-muted)]">{labelled(drinkCount,"type")}</span>
        </header>
        <span id="receive-stock" />
        {canFilter && <div className="border-b border-[var(--rule)] px-3 pt-2.5 sm:px-4">
          <div className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg bg-[var(--surface-soft)] px-3 focus-within:outline-2 focus-within:outline-emerald-700">
            <svg aria-hidden="true" className="size-4 shrink-0 text-[var(--review-muted)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>
            <input type="search" aria-label="Find a drink in stock" value={search} onChange={event => setSearch(event.target.value)}
              placeholder="Find a drink" className="min-h-11! min-w-0 flex-1 border-0! bg-transparent! p-0! text-base outline-none! sm:text-sm" />
          </div>
          <div role="group" aria-label="Filter drinks by stock" className="flex flex-wrap gap-x-1 pt-0.5">
            {filters.map(([key,title]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
              className={`${chip} ${filter === key ? "bg-emerald-50 text-emerald-900" : "text-[var(--review-muted)]"}`}>{title}</button>)}
          </div>
          {isPaged && <p className="pb-2 text-xs text-[var(--review-muted)]">Search and filters cover this page.</p>}
        </div>}
        <p role="status" aria-atomic="true" className={filtered ? "px-4 pt-2 text-xs text-[var(--review-muted)]" : "sr-only"}>
          {filtered ? `${labelled(shownDrinks.length,"match")}` : ""}
        </p>
        {shownDrinks.length ? <ul aria-label="Drinks on hand" className="divide-y divide-[var(--rule)] px-3 sm:px-4">
          {shownDrinks.map(d => <li key={d.id} className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 py-2 sm:gap-3">
            <div className="size-9 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-soft)]"><ProductImage src={d.image} name={d.name} fallback={<span className="grid size-full place-items-center text-[var(--review-muted)]" aria-hidden="true"><CustomerIcon name="bottle" className="size-5" /></span>} /></div>
            <div className="min-w-0"><h3 className="break-words text-sm font-semibold leading-5 sm:text-base">{d.name}</h3>{d.size && <p className="text-xs text-[var(--review-muted)]">{d.size}</p>}{d.price ? <Link href={d.price} aria-label={`Set selling price for ${d.name}`} className="mt-1 inline-flex min-h-6 items-center text-xs font-semibold text-emerald-900 underline underline-offset-2">Set selling price</Link>
              : d.purchaseOnly && <p className="text-xs text-[var(--review-muted)]">Selling price not set</p>}</div>
            <div className="max-w-24 text-right sm:max-w-none">
              {depotLowStock && lowStockDrink(d) && <span className="block text-xs font-semibold text-amber-800 dark:text-amber-300">Low stock</span>}
              <DrinkQuantity drink={d} />
              {d.count && <Link href={d.count} className="inline-flex min-h-11 items-center text-xs font-semibold text-emerald-900">Set count</Link>}
            </div>
            {d.receive && <Link href={d.receive} aria-label={`Add stock: ${d.name}`} className="grid size-11 place-items-center rounded-lg text-emerald-900 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-700"><span className="text-xl leading-none" aria-hidden="true">+</span></Link>}
          </li>)}
        </ul> : <div className="p-4 text-sm text-[var(--review-muted)]">
          <p>{filter === "low" && !tokens.length ? "No low-stock drinks." : filtered ? "No drinks match your search or filter." : "No drinks are listed yet."}</p>
          {filtered && <button type="button" className="min-h-11 font-semibold text-emerald-900" onClick={() => { setSearch(""); setFilter("all"); }}>Clear search and filter</button>}
        </div>}
        {children}
      </section>
      <section id="stock-empties" className={`${view === "empties" ? "block" : "hidden lg:block"} min-w-0 rounded-2xl border border-[var(--rule)] bg-[var(--surface)]`} aria-labelledby="stock-empties-title">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] px-4">
          <h2 id="stock-empties-title" className="font-extrabold">Empties</h2>
          {emptiesLink && <Link href={emptiesLink} className="inline-flex min-h-11 items-center text-xs font-semibold text-emerald-900">Manage empties <CustomerIcon name="chevron" className="ml-1 size-3.5" /></Link>}
        </header>
        {complete !== undefined && <div className="p-4">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Complete sets by brewery</h3>
            {completeTotal !== null && <strong className="text-base tabular-nums">{number(completeTotal)}</strong>}
          </div>
          {complete ? <dl className="mt-2 grid grid-cols-3 gap-1.5">
            {breweries.map(brewery => <div key={brewery} className="min-w-0 rounded-lg bg-[var(--surface-soft)] p-2.5">
              <dt className="min-h-8 break-words text-xs leading-4 text-[var(--review-muted)]">{breweryLabels[brewery]}</dt>
              <dd className="mt-0.5 text-lg font-extrabold leading-none tabular-nums">{number(complete[brewery] ?? 0)}</dd>
            </div>)}
          </dl> : <p className="mt-2 text-sm text-[var(--review-muted)]">Brewery counts unavailable. Refresh to try again.</p>}
        </div>}
        <CountDisclosure title="Crates counted by type" count={crateTotal} rows={crates} empty="No on-hand crates recorded." unit="empty crates" />
        <CountDisclosure title="Loose empty bottles" count={bottleTotal} rows={bottles} empty="No loose empty bottles recorded." unit="loose empty bottles" />
        <p className="border-t border-[var(--rule)] px-4 py-2 text-xs leading-4 text-[var(--review-muted)]">On hand only. Empties customers owe are not included.</p>
      </section>
    </div>
    {!purchasesEnabled && <p className="text-sm text-[var(--review-muted)]">Purchases are not enabled for this depot yet.</p>}
  </section>;
}
