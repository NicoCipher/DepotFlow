"use client";

import Link from "next/link";
import { useActionState } from "react";
import { postOwnerStartingStock } from "@/app/businesses/[businessId]/opening/actions";
import { CustomerIcon } from "./customer-icon";
import type { OwnerStartingStock } from "@/domain/owner-starting-stock";

export function OwnerStartingStockCard({ businessId, launch, editing = true, savedPacks = [] }: {
  businessId: string; launch: OwnerStartingStock; editing?: boolean;
  savedPacks?: { id: string; name: string; quantity: string }[];
}) {
  const [status, action, pending] = useActionState(postOwnerStartingStock, { message: "", stale: false });
  const hasSavedPacks = launch.state === "blocked" && savedPacks.length > 0;
  return (
    <section aria-labelledby="owner-starting-stock" className="rounded-2xl border border-[var(--rule)] bg-white p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <CustomerIcon name={launch.state === "posted" ? "check" : "crate"} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--review-muted)]">{launch.state === "posted" ? "Completed" : "Starting stock"}</p>
          <h2 id="owner-starting-stock" className="mt-1 text-lg font-extrabold">{
            launch.state === "ready" ? "Post starting stock" :
            launch.state === "posted" ? "Starting stock posted" : "Stock isn’t ready to post"
          }</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--review-muted)]">{
            launch.state === "ready" ? `Post the saved quantities for ${launch.count} ${launch.count === 1 ? "drink" : "drinks"}. This won’t open sales or post empty returns.` :
            launch.state === "posted" ? `${launch.count} ${launch.count === 1 ? "drink is" : "drinks are"} in Stock. Sales stay off until empty returns and checkout are ready.` :
            launch.state === "unavailable" ? "Stock posting isn’t available yet. Your setup stays saved." :
            hasSavedPacks ? "This step can post stock in crates, but not cartons or other packs yet. Your counts and prices are saved. No need to enter them again." :
            "Your setup stays saved. Review your counts, packaging and prices before trying again."
          }</p>
        </div>
      </div>
      {hasSavedPacks && <ul aria-label="Saved packs not yet postable" className="mt-3 divide-y divide-[var(--rule)] rounded-xl border border-[var(--rule)] px-3">
        {savedPacks.map(pack => <li key={pack.id} className="py-2 text-sm">
          <strong>{pack.name}</strong>
          <span className="ml-2 text-[var(--review-muted)]">{pack.quantity}</span>
        </li>)}
      </ul>}
      {"deferredCount" in launch && launch.deferredCount > 0 &&
        <p className="mt-3 rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-sm">
          {launch.deferredCount} checked-zero {launch.deferredCount === 1 ? "drink stays" : "drinks stay"} in setup for later. No stock is created for them.
        </p>}
      {launch.state === "ready" && launch.items && <>
        <details className="mt-3 rounded-xl border border-[var(--rule)] px-3 py-2">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold">Review on-hand drinks and prices</summary>
          <ul aria-label="On-hand drinks to post" className="divide-y divide-[var(--rule)]">
            {launch.items.map(row => <li key={row.id} className="space-y-1 py-3 text-sm">
              <p className="font-semibold">{row.name}</p>
              <p className="text-[var(--review-muted)]">{row.full.toLocaleString("en-NG")} full · {row.loose.toLocaleString("en-NG")} loose · {row.pack} per crate</p>
              <p className="text-[var(--review-muted)]">₦{row.selling.toLocaleString("en-NG")} per full crate</p>
            </li>)}
          </ul>
        </details>
        <p className="mt-3 text-xs text-[var(--review-muted)]">Check that the saved counts include any stock moved since counting.</p>
      </>}
      {launch.state === "ready" && editing && <form action={action} className="mt-4 space-y-2">
        <input type="hidden" name="business" value={businessId} />
        <input type="hidden" name="token" value={launch.token} />
        <button type="submit" className="primary min-h-12 w-full" disabled={pending || status.stale}>{pending ? "Posting…" : "Post starting stock"}</button>
        {status.message && <p role="status" className="text-sm">{status.message}</p>}
        {status.stale && <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>Reload saved review</button>}
      </form>}
      {launch.state === "posted" && editing &&
        <Link href={`/businesses/${businessId}/stock`} className="primary mt-4 flex min-h-12 items-center justify-center gap-2">
          View starting stock <CustomerIcon name="arrow" className="size-4" />
        </Link>}
    </section>
  );
}
