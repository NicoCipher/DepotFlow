"use client";

import { useActionState } from "react";
import { confirmOpeningCrates } from "@/app/businesses/[businessId]/drinks/count-list/actions";
import { CustomerIcon } from "@/components/customer-icon";

export type CrateReviewRow = {
  id: string; name: string; label: string; pockets: number; bottleSize: string;
  fullCrates: number; looseBottles: number;
};

export function ConfirmOpeningCrates({ businessId, token, rows }: {
  businessId: string; token: string; rows: CrateReviewRow[];
}) {
  const [state, action, pending] = useActionState(confirmOpeningCrates, { message: "", stale: false });
  return (
    <section aria-labelledby="opening-crates-title" className="space-y-3 rounded-2xl border border-[var(--rule)] p-4">
      <div className="flex items-start gap-3">
        <CustomerIcon name="crate" className="size-5 shrink-0" />
        <div>
          <h2 id="opening-crates-title" className="font-bold">Match saved counts to crates</h2>
          <p className="mt-1 text-sm">Check that these match the drinks you counted. Your quantities stay the same.</p>
        </div>
      </div>
      <ul className="divide-y divide-[var(--rule)]">
        {rows.map(row => <li key={row.id} className="py-2 text-sm">
          <p className="break-words font-semibold">{row.name} · {row.bottleSize}</p>
          <p>{row.label} · {row.pockets} pockets</p>
          <p className="text-[var(--review-muted)]">{row.fullCrates} full · {row.looseBottles} loose</p>
        </li>)}
      </ul>
      <form action={action} className="space-y-2">
        <input type="hidden" name="business" value={businessId} />
        <input type="hidden" name="token" value={token} />
        <button type="submit" className="primary min-h-12 w-full" disabled={pending || state.stale}>
          {pending ? "Confirming…" : "Confirm crate matches"}
        </button>
        {state.message && <p role="status" className="text-sm">{state.message}</p>}
        {state.stale && <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>
          Reload crate matches
        </button>}
      </form>
    </section>
  );
}
