"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { breweries, breweryLabels, type BreweryCounts } from "@/domain/brewery-surplus-empty-stock";
import { formatQuantity } from "@/domain/quantity";
import { ProductImage } from "@/components/product-image";
import { CustomerIcon } from "@/components/customer-icon";

type Drink = { id: string; name: string; size?: string | null; image: string | null; stock: number | null; units: number; returnable: boolean; receive?: string; count?: string };
export type StockCount = { id: string; name: string; detail?: string | null; quantity: number };

const number = (n: number) => n.toLocaleString("en-NG");
const qtyText = (d: Drink) => d.stock === null ? "Not counted" : d.stock === 0 ? "0" :
  d.returnable ? formatQuantity(d.stock, d.units) : d.units > 1
    ? formatQuantity(d.stock, d.units).replaceAll("crate", "pack").replaceAll("bottle", "unit")
    : `${number(d.stock)} ${d.stock === 1 ? "unit" : "units"}`;

function Register({ rows, empty, unit }: { rows: StockCount[] | null; empty: string; unit: string }) {
  if (!rows) return <p className="px-3 py-2 text-sm text-[var(--review-muted)]">Count unavailable. Refresh to try again.</p>;
  if (!rows.length) return <p className="px-3 py-2 text-sm text-[var(--review-muted)]">{empty}</p>;
  return <ul className="divide-y divide-[var(--rule)] px-3">
    {rows.map(row => <li key={row.id} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
      <span className="min-w-0 break-words">{row.name}{row.detail && <small className="block text-[var(--review-muted)]">{row.detail}</small>}</span>
      <strong className="shrink-0 tabular-nums" aria-label={`${row.quantity} ${unit}`}>{number(row.quantity)}</strong>
    </li>)}
  </ul>;
}

export function StockOverview({ name, drinks, drinkCount, complete, crates, bottles, actions, emptiesLink, children, purchasesEnabled = true }: {
  name: string; drinks: Drink[]; drinkCount: number; complete?: BreweryCounts | null;
  crates: StockCount[] | null; bottles: StockCount[] | null; actions: ReactNode;
  emptiesLink?: string; children?: ReactNode; purchasesEnabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const find = search.trim().toLowerCase();
  const shownDrinks = find ? drinks.filter(d => `${d.name} ${d.size ?? ""}`.toLowerCase().includes(find)) : drinks;
  const completeTotal = complete ? Object.values(complete).reduce((n, qty) => n + qty, 0) : null;
  const bottleTotal = bottles ? bottles.reduce((n, row) => n + row.quantity, 0) : null;
  const crateTotal = crates ? crates.reduce((n, row) => n + row.quantity, 0) : null;
  return <section className="mx-auto w-full max-w-5xl space-y-4 pb-8">
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div><p className="text-xs font-semibold text-[var(--review-muted)]">{name}</p><h1 className="text-2xl font-extrabold md:text-3xl">Current stock</h1></div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </header>
    <div className="grid grid-cols-2 gap-2 lg:hidden">
      <a href="#stock-drinks" className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[var(--rule)] px-3 py-2 text-sm font-semibold"><span>Drinks <small className="block text-[var(--review-muted)]">{number(drinkCount)} types</small></span><CustomerIcon name="chevron" className="size-4" /></a>
      <a href="#stock-empties" className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[var(--rule)] px-3 py-2 text-sm font-semibold"><span>Empties {completeTotal !== null && <small className="block text-[var(--review-muted)]">{number(completeTotal)} complete sets</small>}</span><CustomerIcon name="chevron" className="size-4" /></a>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(17rem,1fr)]">
      <section id="stock-drinks" className="scroll-mt-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)]" aria-labelledby="stock-drinks-title">
        <div className="flex items-center justify-between border-b border-[var(--rule)] px-3 py-3 md:px-4">
          <h2 id="stock-drinks-title" className="font-extrabold">Drinks</h2>
          <span className="text-xs text-[var(--review-muted)]">{number(drinkCount)} {drinkCount === 1 ? "drink" : "drinks"}</span>
        </div>
        <span id="receive-stock" />
        {drinks.length > 6 && <label className="block px-3 pt-2.5 md:px-4">
          <span className="sr-only">Find a drink in stock</span>
          <input type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Find a drink" className="min-h-11 w-full rounded-lg border border-[var(--rule)] px-3 py-2 text-sm" />
        </label>}
        {shownDrinks.length ? <ul aria-label="Drinks on hand" className="divide-y divide-[var(--rule)] px-3 md:px-4">
          {shownDrinks.map(d => <li key={d.id} className="flex items-center gap-2 py-2.5 sm:gap-3">
            <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-soft)]"><ProductImage src={d.image} name={d.name} fallback={<span className="grid size-full place-items-center text-[var(--review-muted)]" aria-hidden="true"><CustomerIcon name="bottle" className="size-5" /></span>} /></div>
            <div className="min-w-0 flex-1"><h3 className="break-words text-sm font-semibold sm:text-base">{d.name}</h3>{d.size && <p className="text-xs text-[var(--review-muted)]">{d.size}</p>}</div>
            <div className="shrink-0 text-right">
              <p className="max-w-28 text-xs font-bold tabular-nums sm:max-w-none sm:text-sm">{qtyText(d)}</p>
              {d.stock === 0 && <p className="text-xs text-[var(--review-muted)]">Out of stock</p>}
              {d.count && <Link href={d.count} className="inline-block py-1 text-xs font-semibold">Set count</Link>}
            </div>
            {d.receive && <Link href={d.receive} aria-label="Add stock" title={`Add stock: ${d.name}`} className="grid size-11 shrink-0 place-items-center rounded-lg border border-[var(--rule)]"><span className="text-lg leading-none" aria-hidden="true">+</span></Link>}
          </li>)}
        </ul> : <p className="p-4 text-sm text-[var(--review-muted)]">{find ? "No matching drinks on this page." : "No drinks on this page."}</p>}
        {children}
      </section>
      <section id="stock-empties" className="min-w-0 scroll-mt-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)]" aria-labelledby="stock-empties-title">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] px-3 py-3 md:px-4">
          <h2 id="stock-empties-title" className="font-extrabold">Empties</h2>
          {emptiesLink && <Link href={emptiesLink} className="text-xs font-semibold">Manage empties</Link>}
        </header>
        {complete !== undefined && <div className="p-3 md:p-4">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Complete sets by brewery</h3>
            {completeTotal !== null && <strong className="text-lg tabular-nums">{number(completeTotal)}</strong>}
          </div>
          {complete ? <dl className="mt-2 grid grid-cols-3 gap-1.5">
            {breweries.map(brewery => <div key={brewery} className="min-w-0 rounded-lg bg-[var(--surface-soft)] p-2">
              <dt className="min-h-8 break-words text-xs leading-4 text-[var(--review-muted)]">{breweryLabels[brewery]}</dt>
              <dd className="font-bold tabular-nums">{number(complete[brewery] ?? 0)}</dd>
            </div>)}
          </dl> : <p className="mt-2 text-sm text-[var(--review-muted)]">Brewery counts unavailable. Refresh to try again.</p>}
        </div>}
        <details className="border-t border-[var(--rule)]">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold md:px-4"><span>Crates counted by type</span><span className="tabular-nums">{crateTotal === null ? "—" : number(crateTotal)} <span aria-hidden="true">⌄</span></span></summary>
          <Register rows={crates} empty="No on-hand crates recorded." unit="empty crates" />
        </details>
        <details className="border-t border-[var(--rule)]">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold md:px-4"><span>Loose empty bottles</span><span className="tabular-nums">{bottleTotal === null ? "—" : number(bottleTotal)} <span aria-hidden="true">⌄</span></span></summary>
          <Register rows={bottles} empty="No loose empty bottles recorded." unit="loose empty bottles" />
        </details>
        <p className="border-t border-[var(--rule)] px-3 py-2 text-xs text-[var(--review-muted)] md:px-4">Only stock counted at this depot. Customer balances are separate.</p>
      </section>
    </div>
    {!purchasesEnabled && <p className="text-sm text-[var(--review-muted)]">Purchases are not enabled for this depot yet.</p>}
  </section>;
}
