import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import type { BreweryCode, BreweryEmptyDetails, EmptyDetail } from "@/domain/brewery-empty-details";
import type { BreweryCounts } from "@/domain/brewery-surplus-empty-stock";

const breweries = [
  { code: "NB", name: "NB", mark: "NB", color: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" },
  { code: "IB", name: "International Breweries", mark: "IB", color: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" },
  { code: "GN", name: "Guinness", mark: "G", color: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
] as const;

function DetailList({ label, values, packingLinks }: { label: string; values: EmptyDetail[] | null; packingLinks?: ReadonlyMap<string,string> }) {
  return <section aria-label={label}>
    <h3 className="text-sm font-bold">{label}</h3>
    {values === null ? <p className="text-sm text-[var(--review-muted)]">Couldn’t verify this stock. Try reloading.</p> :
      !values.length ? <p className="text-sm text-[var(--review-muted)]">None recorded in stock.</p> :
      <ul className="divide-y divide-[var(--rule)]">
        {values.map(row => <li key={row.id} className="flex gap-2 py-1.5 text-sm">
          <span className="min-w-0 flex-1 break-words">{row.name}{row.detail && <small className="ml-1 text-[var(--review-muted)]">· {row.detail}</small>}
            {packingLinks?.has(row.id) && <Link href={packingLinks.get(row.id)!} className="depot-flow-control flex min-h-11 w-fit"
              prefetch={false} aria-label={`Pack empty sets with ${row.name} bottles`}>Pack empty sets</Link>}
          </span>
          <strong className="shrink-0 tabular-nums">{row.quantity}</strong>
        </li>)}
      </ul>}
  </section>;
}

function EmptyDetails({ values, packingLinks }: { values: BreweryEmptyDetails; packingLinks?: ReadonlyMap<string,string> }) {
  return <div className="space-y-3 pb-3 pl-11 pr-1">
    <DetailList label="Crates recorded separately" values={values.crates} />
    <DetailList label="Loose empty bottles" values={values.bottles} packingLinks={packingLinks} />
  </div>;
}

export function DepotEmptyStockHeader({
  stockHref, customerReturnsHref, hasSavedReturns = false, openSavedReturns = false, totals, details, packingLinks, packingRecovery, children,
}: {
  stockHref: string; customerReturnsHref?: string; hasSavedReturns?: boolean; openSavedReturns?: boolean;
  totals: BreweryCounts; details?: Record<BreweryCode | "unassigned", BreweryEmptyDetails>;
  packingLinks?: ReadonlyMap<string,string>; packingRecovery?: ReactNode; children: ReactNode;
}) {
  return <section className="mx-auto w-full max-w-xl space-y-4 px-1 pb-8">
    <header>
      <Link href={stockHref} className="depot-flow-control -ml-3 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
      </Link>
      <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Empty crates</h1>
    </header>
    <section aria-labelledby="brewery-stock-counts">
      <h2 id="brewery-stock-counts" className="text-sm font-semibold text-[var(--review-muted)]">Complete sets in stock</h2>
      <div className="mt-1 divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
        {breweries.map(row => <details key={row.code} className="group">
          <summary className="grid min-h-14 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-0.5 py-2 [&::-webkit-details-marker]:hidden">
            <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-lg text-[11px] font-black tracking-tight ${row.color}`}>{row.mark}</span>
            <span className="break-words text-[15px] font-extrabold leading-tight sm:text-base">{row.name}</span>
            <strong className="text-[1.65rem] font-extrabold leading-none tracking-tight tabular-nums">{totals[row.code] ?? 0}<span className="sr-only"> complete sets</span></strong>
            <CustomerIcon name="chevron" className="size-4 shrink-0 group-open:rotate-90" />
          </summary>
          <EmptyDetails values={details?.[row.code] ?? { crates:null, bottles:null }} packingLinks={packingLinks} />
        </details>)}
      </div>
      <p className="mt-2 text-xs leading-4 text-[var(--review-muted)]">A full crate of empty bottles. Loose empties and anything still owed aren’t counted here.</p>
    </section>
    {details && Boolean(details.unassigned.crates?.length || details.unassigned.bottles?.length) &&
      <details className="border-b border-[var(--rule)]">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold">Empties without a verified brewery</summary>
        <EmptyDetails values={details.unassigned} />
      </details>}
    {packingRecovery}
    {customerReturnsHref && <Link href={customerReturnsHref} className="primary flex min-h-11 w-full items-center gap-2.5 px-3.5">
      <CustomerIcon name="empties-return" className="size-5 shrink-0" /> <span className="flex-1">Record returned crates</span>
      <CustomerIcon name="chevron" className="size-4 shrink-0" />
    </Link>}
    {(hasSavedReturns || openSavedReturns) ? <details className="group border-y border-[var(--rule)]" open={openSavedReturns || undefined}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2.5 py-2 [&::-webkit-details-marker]:hidden">
        <CustomerIcon name="attention" className="size-5 shrink-0 text-amber-700 dark:text-amber-300" />
        <span className="min-w-0 flex-1">
          <span className="block font-bold">Review older returns</span>
          <span className="block text-xs text-[var(--review-muted)]">{hasSavedReturns ? "Needs attention · check for sets not yet counted" : "Saved return pages"}</span>
        </span>
        <CustomerIcon name="chevron" className="size-4 shrink-0 group-open:rotate-90" />
      </summary>
      <div className="border-t border-[var(--rule)] pb-3 pt-3">{children}</div>
    </details> : <p className="flex items-center gap-2 border-t border-[var(--rule)] pt-3 text-sm text-[var(--review-muted)]">
      <CustomerIcon name="check" className="size-4 shrink-0" /> No older returns to review.
    </p>}
  </section>;
}
