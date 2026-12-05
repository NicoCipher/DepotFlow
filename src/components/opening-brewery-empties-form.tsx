"use client";
import { useActionState, useState } from "react";
import { saveBreweryEmpties } from "@/app/businesses/[businessId]/drinks/opening-empties/actions";
import { OPENING_BREWERIES, type BreweryEmptyCount } from "@/domain/opening-brewery-empties";

export function OpeningBreweryEmptiesForm({ businessId, rows }: {businessId: string; rows: BreweryEmptyCount[]}) {
  const [state, action, pending] = useActionState(saveBreweryEmpties, { message: "" });
  const [values, setValues] = useState(() => Object.fromEntries(rows.map(r => [r.brewery, r.quantity?.toString() ?? ""])));
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="business" value={businessId} />
      {rows.map(({ brewery, quantity, revision }) => (
        <div key={brewery} className="grid gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
          <label htmlFor={`crates-${brewery}`} className="font-bold">{OPENING_BREWERIES[brewery]}</label>
          <input type="hidden" name={`rev:${brewery}`} value={revision ?? ""} />
          <input id={`crates-${brewery}`} name={brewery} type="number" inputMode="numeric" min={0} max={2147483647} step={1}
            value={values[brewery] ?? ""} onChange={e => setValues({ ...values, [brewery]: e.target.value })}
            onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
          <p className="text-sm text-[var(--review-muted)]">{quantity === null ? "Not counted" : `${quantity} empty crates saved`}</p>
        </div>
      ))}
      <p className="text-sm text-[var(--review-muted)]">Leave a brewery blank to count it later. Enter zero only if you checked and found none.</p>
      {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
      <button className="primary min-h-12 w-full" disabled={pending || state.stale}>{pending ? "Saving…" : "Save empty crate counts"}</button>
      {state.stale && <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>Reload counts</button>}
    </form>
  );
}
