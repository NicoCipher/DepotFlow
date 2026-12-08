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
  return <section aria-label="Possible matches" className="space-y-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3">
    <p role="status" className="font-semibold">Already on the list?</p>
    <p className="text-sm">Choose an existing customer, or confirm this is someone different.</p>
    {matches.map(customer => {
      const label = <><span className="min-w-0 flex-1 break-words">{customer.name}
        {customer.phone && <span className="block text-xs font-normal">{customer.phone}</span>}</span>
        <span className="shrink-0 text-sm">Use <span className="sr-only">this customer</span></span></>;
      const style = "secondary flex min-h-11 w-full justify-between gap-2 text-left";
      return onPick ? <button key={customer.id} type="button" disabled={disabled}
        className={style} onClick={() => onPick(customer.id)}>{label}</button> :
        <Link key={customer.id} className={style} href={hrefFor(customer.id)}>{label}</Link>;
    })}
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={acknowledged} disabled={disabled}
        name="confirm_possible_duplicate" value="yes"
        onChange={event => onAcknowledge(event.currentTarget.checked)}/>
      This is a different customer
    </label>
  </section>;
}
