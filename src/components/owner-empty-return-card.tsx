"use client";

import { useActionState } from "react";
import { postOwnerEmptyReturns } from "@/app/businesses/[businessId]/opening/actions";
import { CustomerIcon } from "./customer-icon";
import type { EmptyReturnItem, OwnerEmptyReturnHandoff } from "@/domain/owner-empty-returns";

const breweryLabels = { NB:"Nigerian Breweries", IB:"International Breweries", GN:"Guinness" } as const;
const blockedCopy: Record<string,string> = {
  previous_opening:"Empty stock was already entered another way. DepotFlow won’t add those counts twice.",
  source_changed:"The saved empty-return counts or catalogue changed. The earlier review needs to be reconciled.",
  ambiguous_identity:"More than one saved line points to the same return type. DepotFlow won’t post either line automatically.",
  counting_unavailable:"The empty-return writer isn’t available. Your saved counts are unchanged.",
  starting_stock:"Post filled-drink stock first.",
};

function list(items: EmptyReturnItem[], posted: boolean) {
  return <ul aria-label="Saved empty-return counts" className="divide-y divide-[var(--rule)]">
    {items.map(row => <li key={row.brewery + ":" + row.key} className="py-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">{row.kind === "complete" ? `${breweryLabels[row.brewery]} complete returns` : row.label}</p>
        <p className="shrink-0 tabular-nums font-bold">{row.quantity.toLocaleString("en-NG")}</p>
      </div>
      <p className="mt-1 text-xs text-[var(--review-muted)]">{
        row.disposition === "exact" ? (posted ? "In empty stock" : "Will go into empty stock")
          : row.disposition === "brewery_pool" ? "Kept together by brewery; not available at checkout"
          : "Saved separately until the exact inventory type is verified"
      }</p>
    </li>)}
  </ul>;
}

export function OwnerEmptyReturnCard({ businessId, state }: { businessId: string; state: OwnerEmptyReturnHandoff }) {
  const [answer, action, busy] = useActionState(postOwnerEmptyReturns, { message:"", stale:false });
  const posted = state.state === "posted";
  const exact = state.state === "blocked" ? 0 : state.items.filter(item => item.disposition === "exact").length;
  const setCount = state.state === "blocked" ? 0 : state.items.filter(item => item.disposition === "brewery_pool").reduce((sum,item) => sum+item.quantity,0);
  const unlinked = state.state === "blocked" ? 0 : state.items.filter(item => item.disposition === "unlinked").length;
  return <section aria-labelledby="empty-returns-handoff-heading" className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-5">
    <div className="flex items-start gap-3">
      <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl">
        <CustomerIcon name={posted ? "check" : "crate"} className="size-5" />
      </span>
      <div>
        <p className="text-xs font-semibold text-[var(--review-muted)]">{posted ? "Recorded" : "Next in setup"}</p>
        <h2 id="empty-returns-handoff-heading" className="mt-1 text-lg font-extrabold">{posted ? "Opening returns carried over" : "Review empty returns"}</h2>
        <p className="mt-1 text-sm leading-6 text-[var(--review-muted)]">{state.state === "blocked"
          ? blockedCopy[state.reason] ?? "DepotFlow couldn’t verify this review. Your saved counts are unchanged."
          : posted ? "Verified extras are in Stock. Grouped or unmatched returns stay separate. Sales are still off."
          : "Use the returns you already counted. DepotFlow will post verified extras and keep the rest separate."}</p>
      </div>
    </div>
    {state.state !== "blocked" && <>
      <p className="text-sm font-semibold">{exact} verified {exact === 1 ? "line" : "lines"} · {setCount.toLocaleString("en-NG")} grouped sets · {unlinked} unmatched {unlinked === 1 ? "line" : "lines"}</p>
      <details className="rounded-xl border border-[var(--rule)] px-3 py-2">
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold">View saved return counts</summary>
        {state.items.length ? list(state.items, posted) : <p className="pb-2 text-sm">All three breweries checked. No empty returns counted.</p>}
      </details>
    </>}
    {state.state === "ready" && <form action={action} className="space-y-2">
      <input type="hidden" name="business" value={businessId} />
      <input type="hidden" name="token" value={state.token} />
      <button type="submit" className="primary min-h-12 w-full" disabled={busy || answer.stale}>
        {busy ? "Posting…" : "Post empty returns"}
      </button>
      {answer.message && <p role="status" className="text-sm">{answer.message}</p>}
      {answer.stale && <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>Reload saved returns</button>}
    </form>}
  </section>;
}
