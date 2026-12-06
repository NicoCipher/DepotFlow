import { DepotGoldbergHandoffButton } from "./depot-goldberg-handoff-button";
import type { parseGoldbergHandoff } from "@/domain/depot-goldberg-handoff";
import Link from "next/link";
import type { depotDraftProgress, depotDraftReview } from "@/domain/depot-draft-review";
import { OPENING_BREWERIES } from "@/domain/opening-brewery-empties";
import { openingPricePackLabel } from "@/domain/depot-opening-prices";
import { CustomerIcon } from "./customer-icon";

const naira = new Intl.NumberFormat("en-NG", { style:"currency", currency:"NGN", maximumFractionDigits:0, minimumFractionDigits:0 });
type Draft = ReturnType<typeof depotDraftReview>;
type Progress = ReturnType<typeof depotDraftProgress>;
const progressActions = {
  count: {title:"Finish counting drinks", description:"Save a starting count for every drink you selected.", path:"/drinks/count-list", label:"Count drinks"},
  returns: {title:"Finish checking empty returns", description:"Count the remaining breweries or confirm there are none on hand.", path:"/drinks/opening-empties", label:"Count returns"},
  mapping: {title:"A drink’s pack needs checking", description:"Your counts are saved. Open the drink list to see which pack is blocking prices.", path:"/drinks/count-list", label:"Check drink counts"},
  prices: {title:"Finish setting prices", description:"Some selected drinks still need a selling price.", path:"/drinks/opening-prices", label:"Set prices"},
  verify: {title:"Some saved records couldn’t be verified", description:"Go back to setup and reopen the review. No records were changed.", path:"/drinks", label:"Return to setup"},
} as const;
function ReviewHeading({icon, title, meta}: {icon:"bottle" | "crate"; title:string; meta:string}) {
  return <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl [&::-webkit-details-marker]:hidden">
    <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl">
      <CustomerIcon name={icon} className="size-5" />
    </span>
    <span className="min-w-0 flex-1">
      <strong className="block text-base">{title}</strong>
      <span className="block text-sm text-[var(--review-muted)]">{meta}</span>
    </span>
    <CustomerIcon name="chevron" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
  </summary>;
}

export function DepotDraftReview({ base, name, draft, progress, handoff, businessId }: {base:string; name:string; draft:Draft;
  progress?:Progress; handoff?:ReturnType<typeof parseGoldbergHandoff>; businessId?:string}) {
  const posted=handoff?.state==="posted";
  const next = progress && progressActions[progress.next];
  const totals = draft ? [["Drinks counted", draft.rows.length], ["Drinks priced", draft.rows.length], ["Breweries checked", draft.returnGroups.length]] :
    progress ? [["Drinks counted", progress.counted === null ? "Unverified" : `${progress.counted} / ${progress.selected}`],
      ["Drinks priced", progress.priced === null ? "Unverified" : `${progress.priced} / ${progress.selected}`],
      ["Breweries checked", progress.checked === null ? "Unverified" : `${progress.checked} / 3`]] : [];
  return (
    <section aria-labelledby="saved-setup-title" className="mx-auto grid w-full max-w-3xl gap-4">
      <Link href={posted ? base : `${base}/drinks`} className="depot-flow-control -ml-3 justify-self-start">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> {posted ? "Depot Home" : "Back to setup"}
      </Link>
      <header className="depot-identity-card grid gap-2 rounded-2xl border p-4 sm:p-5">
        <span className="depot-identity-eyebrow text-sm font-semibold">{name}</span>
        <h1 id="saved-setup-title" className="text-2xl font-extrabold">Review saved setup</h1>
        <p className="text-sm text-[var(--review-muted)]">{draft ? "These are your saved starting records." : "See what’s saved and what still needs doing."} Reviewing doesn’t turn on sales.</p>
        {totals.length>0 && <dl className="mt-2 grid grid-cols-3 divide-x divide-[var(--rule)] border-t border-[var(--rule)] pt-3">
          {totals.map(([label,value]) =>
            <div key={label} className="flex min-w-0 flex-col gap-1 px-2 first:pl-0 last:pr-0 sm:px-4">
              <dt className="text-xs font-medium leading-snug text-[var(--review-muted)] sm:text-sm">{label}</dt>
              <dd className={`order-first font-extrabold tabular-nums ${value==="Unverified"?"text-xs sm:text-sm":"text-xl"}`}>{value}</dd>
            </div>)}
        </dl>}
      </header>
      {posted && <section className="rounded-2xl border border-[var(--rule)] p-4">
        <h2 className="font-bold">Goldberg is in Starting stock</h2>
        <p className="mt-1 text-sm">The original saved snapshot is below. Other drinks and empty returns were not posted. Sales are still off.</p>
        <Link href={`${base}/stock`} className="primary mt-3 inline-flex min-h-12 items-center">View starting stock</Link>
      </section>}
      {!posted && draft && handoff?.state==="ready" && businessId && <DepotGoldbergHandoffButton businessId={businessId} token={handoff.token} />}
      {!draft ? <div className="grid gap-3 rounded-2xl border border-[var(--rule)] p-4">
        <div className="flex items-start gap-3">
          <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="clipboard" className="size-5" /></span>
          <div>
            <p className="text-xs font-semibold text-[var(--review-muted)]">What’s next</p>
            <h2 className="font-bold">{posted ? "Snapshot saved" : next?.title ?? "Saved setup isn’t ready to review"}</h2>
            <p className="mt-1 text-sm text-[var(--review-muted)]">{posted ? "The remaining draft work is on hold during the stock pilot." : next?.description ?? "Confirm your drink choices in setup before reviewing saved counts and prices."}</p>
          </div>
        </div>
        {!posted && <Link href={base+(next?.path ?? "/drinks")} className="primary flex min-h-12 items-center justify-center gap-2 sm:justify-self-start">
          {next?.label ?? "Return to setup"} <CustomerIcon name="arrow" className="size-4" />
        </Link>}
      </div> : <>
        <details className="group rounded-2xl border border-[var(--rule)] p-4">
          <ReviewHeading icon="bottle" title="Drinks & prices" meta="Stock and selling prices by drink" />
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
          {!posted && <div className="mt-2 flex flex-wrap gap-2">
            <Link href={`${base}/drinks/count-list`} className="secondary inline-flex min-h-11 items-center">Edit drink counts</Link>
            <Link href={`${base}/drinks/opening-prices`} className="secondary inline-flex min-h-11 items-center">Edit prices</Link>
          </div>}
        </details>
        <details className="group rounded-2xl border border-[var(--rule)] p-4">
          <ReviewHeading icon="crate" title="Empty returns" meta="Complete returns and extras by brewery" />
          <ul className="mt-3 divide-y divide-[var(--rule)]">
            {draft.returnGroups.map(({code,lines}) => <li key={code} className="py-3 text-sm">
              <p className="font-semibold">{OPENING_BREWERIES[code]}</p>
              {lines.length ? <ul>{lines.map(line => <li key={line.key}>{line.label}: {line.quantity}</li>)}</ul> :
                <p>Checked: no returns on hand.</p>}
            </li>)}
          </ul>
          {!posted && <Link href={`${base}/drinks/opening-empties`} className="secondary mt-2 inline-flex min-h-11 items-center">Edit returns</Link>}
        </details>
        <section className="flex items-start gap-3 border-t border-[var(--rule)] px-1 pt-4">
          <CustomerIcon name="person" className="mt-0.5 size-5 shrink-0 text-[var(--review-muted)]" />
          <div className="min-w-0">
            <h2 className="font-bold">Customer balances can wait</h2>
            <p className="mt-1 text-sm text-[var(--review-muted)]">Add customers now if needed. An unrecorded balance stays blank, not zero.</p>
            <Link href={`${base}/customers`} className="depot-flow-control -ml-3 mt-1 inline-flex min-h-11 items-center gap-2">Open customers <CustomerIcon name="chevron" className="size-4" /></Link>
          </div>
        </section>
        {!posted && <div className="grid gap-2">
          <Link href={`${base}/stock`} className="primary flex min-h-12 items-center justify-center gap-2 sm:justify-self-start">
            View opening inventory <CustomerIcon name="arrow" className="size-4" />
          </Link>
          <p className="text-sm text-[var(--review-muted)]">See your saved counts in Stock. They haven’t been posted to live inventory.</p>
        </div>}
      </>}
    </section>
  );
}
