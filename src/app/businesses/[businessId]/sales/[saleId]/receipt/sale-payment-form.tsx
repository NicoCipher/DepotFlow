"use client";

import { useActionState } from "react";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import type { PaymentOffer } from "@/domain/depot-sale-payments";
import { saveSalePayment } from "./sale-payment-action";

export function SalePaymentForm({ depot, sale, request, today, saleDay, remaining, offers }: {
  depot: string; sale: string; request: string; today: string; saleDay: string;
  remaining: number; offers: PaymentOffer[];
}) {
  const [state, submit, pending] = useActionState(saveSalePayment, { saved: false, message: "" });
  const eligible = offers.filter(p => p.amount <= remaining);
  const fields = <>
    <input type="hidden" name="depot" value={depot} />
    <input type="hidden" name="sale" value={sale} />
    <input type="hidden" name="request" value={request} />
  </>;
  return <section className="space-y-3 rounded-2xl border border-[var(--rule)] p-4" aria-label="Pay this sale">
    {state.message && <p role={state.saved ? "status" : "alert"} className="text-sm">{state.message}</p>}
    {!state.saved && <>
      <p className="text-sm text-[var(--review-muted)]">If you recorded the payment already, link that receipt instead of recording it again.</p>
      {eligible.length > 0 && <details className="space-y-2">
        <summary className="min-h-11 cursor-pointer font-semibold">Link a saved payment</summary>
        <form action={submit} className="grid gap-3">
          {fields}
          <input type="hidden" name="mode" value="link" />
          <label className="grid gap-1 text-sm">Payment receipt
            <select name="existing" required defaultValue="">
              <option value="" disabled>Choose a receipt</option>
              {eligible.map(p => <option key={p.id} value={`${p.id}:${p.amount}`}>
                {p.receipt_number} · {p.business_date} · {formatSaleTicketNaira(p.amount)} · {p.method}
              </option>)}
            </select>
          </label>
          <button className="secondary min-h-11" disabled={pending}>Link payment</button>
        </form>
      </details>}
      {Math.floor(remaining)>0 && <details className="space-y-2">
        <summary className="min-h-11 cursor-pointer font-semibold">Record a new payment</summary>
        <form action={submit} className="grid gap-3">
          {fields}
          <input type="hidden" name="mode" value="new" />
          <label className="grid gap-1 text-sm">Amount paid
            <input type="number" inputMode="numeric" name="amount" defaultValue={Math.floor(remaining)}
              required min={1} max={Math.floor(remaining)} step={1} />
          </label>
          <label className="grid gap-1 text-sm">Payment date
            <input type="date" name="day" required defaultValue={today} min={saleDay} max={today} />
          </label>
          <label className="grid gap-1 text-sm">Payment method
            <select name="method" required defaultValue="">
              <option value="" disabled>Choose payment method</option><option value="cash">Cash</option>
              <option value="transfer">Transfer</option><option value="pos">POS</option>
            </select>
          </label>
          <button className="secondary min-h-11" disabled={pending}>Save payment</button>
        </form>
      </details>}
    </>}
  </section>;
}
