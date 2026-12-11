import Link from "next/link";
import { breweries, breweryLabels, type BreweryCounts } from "@/domain/brewery-surplus-empty-stock";

export function BrewerySurplusEmptyStock({ totals, nextHref }: { totals: BreweryCounts; nextHref?: string }) {
  return <section aria-labelledby="complete-empties-heading"
    className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2 id="complete-empties-heading" className="text-base font-extrabold">Complete empties by brewery</h2>
      {nextHref && <Link href={nextHref} className="depot-flow-control min-h-11 px-3">Add surplus</Link>}
    </div>
    <dl className="mt-2 grid grid-cols-3 gap-2">
      {breweries.map((brewery) => <div key={brewery} className="min-w-0 rounded-xl bg-[var(--surface-soft)] p-2 sm:p-3">
        <dt className="min-h-8 text-xs leading-4 text-[var(--review-muted)]">{breweryLabels[brewery]}</dt>
        <dd className="mt-1 font-extrabold tabular-nums">{(totals[brewery] ?? 0).toLocaleString("en-NG")}</dd>
      </div>)}
    </dl>
    <p className="mt-3 text-xs leading-5 text-[var(--review-muted)]">
      Includes confirmed opening sets and later customer returns. Kept separate from individual crate types. Use only complete sets accepted by your supplier.
    </p>
  </section>;
}
