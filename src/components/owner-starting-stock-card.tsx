"use client";

import Link from "next/link";
import { useActionState } from "react";
import { postOwnerStartingStock } from "@/app/businesses/[businessId]/opening/actions";
import { CustomerIcon } from "./customer-icon";
import type { OwnerStartingStock } from "@/domain/owner-starting-stock";

export function OwnerStartingStockCard({ businessId, launch, editing = true }: {
  businessId: string; launch: OwnerStartingStock; editing?: boolean;
}) {
  const [status, action, pending] = useActionState(postOwnerStartingStock, { message: "", stale: false });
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
            "At least one drink is missing a verified pack or a current count or selling price. Your setup stays saved."
          }</p>
        </div>
      </div>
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
