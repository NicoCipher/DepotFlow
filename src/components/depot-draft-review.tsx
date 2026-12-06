import Link from "next/link";
import type { depotDraftReview } from "@/domain/depot-draft-review";
import { OPENING_BREWERIES } from "@/domain/opening-brewery-empties";
import { openingPricePackLabel } from "@/domain/depot-opening-prices";
import { CustomerIcon } from "./customer-icon";

const naira = new Intl.NumberFormat("en-NG", { style:"currency", currency:"NGN", maximumFractionDigits:0, minimumFractionDigits:0 });
type Draft = ReturnType<typeof depotDraftReview>;
export function DepotDraftReview({ base, name, draft }: {base:string; name:string; draft:Draft}) {
  return (
    <section className="mx-auto grid w-full max-w-3xl gap-4">
      <Link href={`${base}/drinks`} className="depot-flow-control -ml-3 justify-self-start">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Back to setup
      </Link>
      <header className="depot-identity-card grid gap-1 rounded-2xl border p-4 sm:p-5">
        <span className="text-sm font-semibold">{name}</span>
        <h1 className="text-2xl font-extrabold">Review saved setup</h1>
        <p className="text-sm text-[var(--review-muted)]">Check your starting counts and prices. This is a preview, not final approval. Nothing here starts sales.</p>
      </header>
      {!draft ? <div className="grid gap-3 rounded-2xl border border-[var(--rule)] p-4">
        <h2 className="font-bold">Saved setup isn’t ready to review</h2>
        <p className="text-sm">The full set of counts and prices couldn’t be verified. Return to setup to see what’s missing or reload if you just saved changes.</p>
      </div> : <>
        <details className="rounded-2xl border border-[var(--rule)] p-4">
          <summary className="cursor-pointer font-bold">Drinks &amp; prices · {draft.rows.length} saved</summary>
          <ul className="mt-3 divide-y divide-[var(--rule)]">
            {draft.rows.map(row => {
              const { pack, unit } = openingPricePackLabel(row.kind);
              return <li key={row.id} className="grid gap-1 py-3 text-sm sm:grid-cols-2">
                <div><p className="font-semibold">{row.name}</p>
                  <p>{row.full} full {row.full===1?pack:`${pack}s`} + {row.looseCount} loose {row.looseCount===1?unit:`${unit}s`}</p>
                </div>
                <div>
                  <p>Sell: {naira.format(row.selling)} / {pack}{row.loose!==null?` · ${naira.format(row.loose)} / ${unit}`:""}</p>
                  <p className="text-[var(--review-muted)]">{row.cost===null?"Cost not set":`Cost: ${naira.format(row.cost)} / ${pack}`}</p>
                </div>
              </li>;
            })}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Link href={`${base}/drinks/count-list`} className="secondary inline-flex min-h-11 items-center">Edit drink counts</Link>
            <Link href={`${base}/drinks/opening-prices`} className="secondary inline-flex min-h-11 items-center">Edit prices</Link>
          </div>
        </details>
        <details className="rounded-2xl border border-[var(--rule)] p-4">
          <summary className="cursor-pointer font-bold">Empty returns · 3 breweries counted</summary>
          <ul className="mt-3 divide-y divide-[var(--rule)]">
            {draft.returnGroups.map(({code,lines}) => <li key={code} className="py-3 text-sm">
              <p className="font-semibold">{OPENING_BREWERIES[code]}</p>
              {lines.length ? <ul>{lines.map(line => <li key={line.key}>{line.label}: {line.quantity}</li>)}</ul> :
                <p>No returns counted for this brewery.</p>}
            </li>)}
          </ul>
          <Link href={`${base}/drinks/opening-empties`} className="secondary mt-2 inline-flex min-h-11 items-center">Edit returns</Link>
        </details>
        <section className="rounded-2xl border border-[var(--rule)] p-4">
          <h2 className="font-bold">Customers</h2>
          <p className="mt-1 text-sm text-[var(--review-muted)]">You can add customers now and enter opening balances later. A blank balance does not mean zero.</p>
          <Link href={`${base}/customers`} className="secondary mt-3 inline-flex min-h-11 items-center">Open customers</Link>
        </section>
      </>}
    </section>
  );
}
