import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import type { BreweryCounts } from "@/domain/brewery-surplus-empty-stock";

/** The shared brewery pool is not the number of crates owed by customers. */
export function DepotEmptyStockHeader({stockHref,totals,children}:{
  stockHref:string; totals:BreweryCounts; children:ReactNode;
}) {
  return <section className="mx-auto w-full max-w-xl space-y-4 px-1 pb-8">
    <header>
      <Link href={stockHref} className="depot-flow-control -ml-3 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
      </Link>
      <div className="mt-1 flex items-center gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="crate" className="size-5" /></span>
        <div>
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Empty crates</h1>
          <p className="text-sm text-[var(--review-muted)]">Complete sets at the depot</p>
        </div>
      </div>
    </header>
    <section aria-label="Complete sets at the depot" className="border-y border-[var(--rule)] py-3">
      <dl className="grid grid-cols-3 divide-x divide-[var(--rule)] text-center">
        {([["NB","NB"],["IB","Int’l Breweries"],["GN","Guinness"]] as const).map(([code,label])=>
          <div key={code} className="min-w-0 px-1.5">
            <dt className="text-xs font-semibold leading-4 text-[var(--review-muted)]">{label}</dt>
            <dd className="mt-1 text-xl font-extrabold leading-tight tabular-nums">{totals[code] ?? 0}</dd>
          </div>)}
      </dl>
      <p className="mt-3 text-xs leading-4 text-[var(--review-muted)]">Full crates with all their empty bottles. Loose empties and crates still owed aren’t included.</p>
    </section>
    {children}
  </section>;
}
