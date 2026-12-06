"use client";

import { useActionState } from "react";
import { postOwnerEmptyReturns } from "@/app/businesses/[businessId]/opening/actions";
import { CustomerIcon } from "./customer-icon";
import type { EmptyReturnItem, OwnerEmptyReturnHandoff } from "@/domain/owner-empty-returns";

const breweryLabels = { NB: "Nigerian Breweries", IB: "International Breweries", GN: "Guinness" } as const;
const blockedCopy: Record<string,string> = {
  previous_opening: "Empty stock was already entered another way. DepotFlow won’t add those counts twice.",
  source_changed: "The saved counts or catalogue changed. Nothing was posted from that review.",
  ambiguous_identity: "Two saved lines point to the same return type. DepotFlow won’t post those counts automatically.",
  counting_unavailable: "Posting isn’t available yet. Your empty-return counts are still saved.",
  starting_stock: "Post filled-drink stock first.",
};
const format = (value: number) => value.toLocaleString("en-NG");

function CountRows({ items, label }: { items: EmptyReturnItem[]; label: string }) {
  return <ul aria-label={label} className="divide-y divide-[var(--rule)]">
    {items.map(row => <li key={row.brewery + ":" + row.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0 break-words font-medium">{row.label}</span>
      <span className="shrink-0 font-bold tabular-nums">{format(row.quantity)}</span>
    </li>)}
  </ul>;
}

export function OwnerEmptyReturnCard({ businessId, state }: { businessId: string; state: OwnerEmptyReturnHandoff }) {
  const [answer, action, busy] = useActionState(postOwnerEmptyReturns, { message: "", stale: false });
  const posted = state.state === "posted";
  const items = state.state === "blocked" ? [] : state.items;
  const exact = items.filter(row => row.disposition === "exact");
  const pools = items.filter(row => row.disposition === "brewery_pool");
  const unmatched = items.filter(row => row.disposition === "unlinked");
  const count = (kind: "crate" | "bottle") => exact.reduce((sum, row) => sum + (row.kind === kind ? row.quantity : 0), 0);
  const sets = pools.reduce((sum, row) => sum + row.quantity, 0);
  return (
    <section aria-labelledby="empty-returns-handoff-heading" className="space-y-4 rounded-3xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-6">
      <header className="flex items-start gap-3">
        <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <CustomerIcon name={posted ? "check" : "return"} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-[var(--review-muted)]">{posted ? "Recorded" : "Next in setup"}</p>
          <h2 id="empty-returns-handoff-heading" className="scroll-mt-4 text-xl font-extrabold tracking-tight">
            {posted ? "Opening returns carried over" : "Review empty returns"}
          </h2>
          <p className="mt-1 text-sm leading-5 text-[var(--review-muted)]">
            {state.state === "blocked" ? (blockedCopy[state.reason] ?? "DepotFlow couldn’t verify this review.") :
              posted ? "Your saved counts are preserved. Nothing was counted twice." : "Use the counts you already saved. No re-entry needed."}
          </p>
        </div>
      </header>
      {state.state !== "blocked" && (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            <section aria-label={posted ? "In empty stock" : "Goes into empty stock"} className="min-w-0 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3.5 sm:p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold">
                <CustomerIcon name="check" className="size-4 shrink-0" />
                {posted ? "In empty stock" : "Goes into empty stock"}
              </h3>
              <p className="mt-1 text-xs leading-5 text-[var(--review-muted)]">Exact crate and bottle types DepotFlow recognizes.</p>
              <dl className="mt-3 grid grid-cols-2 divide-x divide-[var(--rule)]">
                <div className="min-w-0 pr-2"><dt className="text-xs font-semibold">Bare crates</dt><dd className="text-2xl font-extrabold tabular-nums">{format(count("crate"))}</dd></div>
                <div className="min-w-0 pl-3"><dt className="text-xs font-semibold">Loose bottles</dt><dd className="text-2xl font-extrabold tabular-nums">{format(count("bottle"))}</dd></div>
              </dl>
              {exact.length > 0 && <details className="group mt-2">
                <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                  View verified extras <CustomerIcon name="chevron" className="size-4 shrink-0 group-open:rotate-90" />
                </summary>
                <CountRows items={exact} label="Verified empty stock" />
              </details>}
            </section>
            <section aria-label="Kept separate" className="min-w-0 rounded-2xl border border-amber-600/25 bg-amber-300/10 p-3.5 sm:p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold">
                <CustomerIcon name="attention" className="size-4 shrink-0" /> Kept separate
              </h3>
              <p className="mt-1 text-xs leading-5 text-[var(--review-muted)]">Saved as counted, not available at checkout.</p>
              {pools.length > 0 && (
                <div className="mt-3">
                  <h4 className="text-xs font-semibold">{format(sets)} complete {sets === 1 ? "return" : "returns"} by brewery</h4>
                  <p className="mt-0.5 text-xs leading-5 text-[var(--review-muted)]">A complete return is a crate with its full set of empty bottles.</p>
                  <CountRows label="Complete returns by brewery" items={pools.map(row => ({ ...row, label: breweryLabels[row.brewery] }))} />
                </div>
              )}
              {unmatched.length > 0 && <details className="group mt-1">
                <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                  {format(unmatched.length)} unmatched {unmatched.length === 1 ? "type" : "types"} <CustomerIcon name="chevron" className="size-4 shrink-0 group-open:rotate-90" />
                </summary>
                <CountRows items={unmatched} label="Unmatched extras" />
              </details>}
              {!pools.length && !unmatched.length && <p className="mt-3 text-sm">Nothing needs to be held separately.</p>}
            </section>
          </div>
          {!items.length && <p className="text-sm">You checked all three breweries and recorded no empty returns.</p>}
        </>
      )}
      {state.state === "ready" && <form action={action} className="space-y-2">
        <input type="hidden" name="business" value={businessId} />
        <input type="hidden" name="token" value={state.token} />
        <button type="submit" className="primary flex min-h-12 w-full items-center justify-center gap-2" disabled={busy || answer.stale}>
          {busy ? "Posting…" : "Post empty returns"} <CustomerIcon name="arrow" className="size-4" />
        </button>
        <p className="text-center text-xs text-[var(--review-muted)]">This won’t open sales.</p>
        {answer.message && <p role="status" className="text-sm">{answer.message}</p>}
        {answer.stale && <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>Reload saved returns</button>}
      </form>}
    </section>
  );
}
