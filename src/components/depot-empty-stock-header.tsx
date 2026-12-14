import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import type { BreweryCounts } from "@/domain/brewery-surplus-empty-stock";

const breweryCards = [
  { code: "NB", name: "NB", short: "NB", badge: "bg-[#d5eddf] text-[#0c4d39]" },
  { code: "IB", name: "International Breweries", short: "IB", badge: "bg-[#dcebef] text-[#144f59]" },
  { code: "GN", name: "Guinness", short: "G", badge: "bg-[#f3e7b4] text-[#674815]" },
] as const;

/** These are complete sets in the shared brewery pool, not customer debts. */
export function DepotEmptyStockHeader({stockHref,customerReturnsHref,hasSavedReturns=false,totals,children}:{
  stockHref:string; customerReturnsHref?:string; hasSavedReturns?:boolean; totals:BreweryCounts; children:ReactNode;
}) {
  return <section className="mx-auto w-full max-w-xl space-y-4 px-1 pb-8">
    <header>
      <Link href={stockHref} className="depot-flow-control -ml-3 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
      </Link>
      <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Empty crates</h1>
    </header>
    <section aria-labelledby="brewery-stock-counts" className="overflow-hidden rounded-2xl bg-[#0b4334] px-3.5 pb-1 pt-3 text-white sm:px-5">
      <h2 id="brewery-stock-counts" className="text-xs font-bold tracking-wide text-[#d6eee0]">Complete sets in stock</h2>
      <dl className="mt-1 divide-y divide-white/20">
        {breweryCards.map(row=>
          <div key={row.code} className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 py-2">
            <span aria-hidden="true" className={`flex size-9 shrink-0 items-center justify-center gap-0.5 rounded-xl ${row.badge}`}>
              <CustomerIcon name="crate" className="size-3.5" /><span className="text-[8px] font-black">{row.short}</span>
            </span>
            <dt className="break-words text-[15px] font-extrabold leading-tight text-white sm:text-base">{row.name}</dt>
            <dd className="text-[1.7rem] font-black leading-none tracking-tight tabular-nums text-[#f7fffa]">{totals[row.code] ?? 0}</dd>
          </div>)}
      </dl>
    </section>
    <p className="text-xs leading-4 text-[var(--review-muted)]">Crates with all their empty bottles. Loose empties and crates still owed aren’t included.</p>
    {customerReturnsHref && <Link href={customerReturnsHref} className="primary flex min-h-11 w-full items-center justify-between gap-3 px-4">
      <span className="flex items-center gap-2.5"><CustomerIcon name="empties-return" className="size-5" /> Record a customer return</span>
      <CustomerIcon name="chevron" className="size-4" />
    </Link>}
    {hasSavedReturns && <aside aria-labelledby="empty-stock-attention" className="flex items-start gap-2.5 rounded-xl border border-[#d8b67a] bg-[#fbf2dc] px-3 py-2 text-[#633c12] dark:border-[#7e6030] dark:bg-[#382b17] dark:text-[#f8e6be]">
      <CustomerIcon name="attention" className="mt-1 size-5 shrink-0" />
      <div className="min-w-0">
        <h2 id="empty-stock-attention" className="text-sm font-extrabold">Needs attention</h2>
        <p className="text-sm leading-snug">Check whether any of these older returns still need to be counted in stock.</p>
        <a href="#add-leftover-sets" className="inline-flex min-h-11 items-center font-bold underline underline-offset-2">Review saved returns</a>
      </div>
    </aside>}
    {children}
  </section>;
}
