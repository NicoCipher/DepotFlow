"use client";

import Link from "next/link";
import type { CustomerMatch } from "@/domain/customers";

export function CustomerMatchPanel({
  matches, disabled, acknowledged, onAcknowledge, onPick, hrefFor,
}: {
  matches: CustomerMatch[];
  disabled: boolean;
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  onPick?: (id: string) => void;
  hrefFor: (id: string) => string;
}) {
  if (!matches.length) return null;
  const exactMatch = matches.some(customer => !customer.close);
  return <section aria-label="Possible matches" className={`space-y-2 ${exactMatch ? "rounded-xl border border-amber-200 bg-amber-50 p-2.5" : ""}`}>
    <p role="status" className="text-xs font-bold uppercase tracking-wide text-[var(--review-muted)]">
      {matches.length === 1 ? "Possible match" : "Possible matches"}
    </p>
    {exactMatch && <p className="text-sm leading-5 text-amber-950">Use the existing account if this is the same customer.</p>}
    {matches.map(customer => {
      const label = <><span className="min-w-0 flex-1 break-words text-sm font-bold">{customer.name}
        {customer.phone && <span className="mt-0.5 block text-xs font-normal tabular-nums text-[var(--review-muted)]">{customer.phone}</span>}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-bold text-emerald-800">
          {onPick ? "Select" : "View"} <span className="sr-only">this customer</span>
          <span aria-hidden="true">→</span>
        </span></>;
      const style = "flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 py-2 text-left text-[var(--foreground)] hover:bg-[var(--secondary-hover)] disabled:opacity-60";
      return onPick ? <button key={customer.id} type="button" data-customer-match-choice="" disabled={disabled}
        className={style} onClick={() => onPick(customer.id)}>{label}</button> :
        <Link key={customer.id} data-customer-match-choice="" className={style} href={hrefFor(customer.id)}>{label}</Link>;
    })}
    {exactMatch && <label className="customer-match-confirm">
      <input type="checkbox" checked={acknowledged} disabled={disabled}
        name="confirm_possible_duplicate" value="yes"
        onChange={event => onAcknowledge(event.currentTarget.checked)}/>
      This is a different customer
    </label>}
  </section>;
}
