"use client";

import { CustomerIcon } from "@/components/customer-icon";
import { type ReactNode, useActionState, useId, useState } from "react";
import {
  recordBusinessCustomerPayment,
  type CustomerPaymentState,
} from "./actions";

const initial: CustomerPaymentState = { message: "", saved: false };

export function BusinessCustomerPaymentForm({
  businessId, customerId, requestId, businessDate, outstanding, returnLinks, initiallyOpen = false,
}: {
  businessId: string;
  customerId: string;
  requestId: string;
  businessDate: string;
  outstanding: number;
  returnLinks?: ReactNode;
  initiallyOpen?: boolean;
}) {
  const [stableRequestId] = useState(requestId);
  const [state, action, pending] = useActionState(recordBusinessCustomerPayment, initial);

  const [open, setOpen] = useState(initiallyOpen);
  const panelId = useId();

  return (
    <div id="record-customer-payment" className="scroll-mt-4 space-y-3">
      <div className="relative flex flex-wrap items-center gap-2" role="group" aria-label="Customer actions">
        <button type="button" className="primary inline-flex min-h-11 items-center gap-2" aria-expanded={open} aria-controls={panelId}
          disabled={pending} onClick={() => setOpen(!open)}>
          <CustomerIcon name="money" className="size-4 shrink-0"/> {open ? "Hide payment form" : "Record payment"}
        </button>
        {returnLinks}
      </div>
      <div id={panelId} hidden={!open}>
        <form aria-label="Record a debt payment" action={action} className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
        <input type="hidden" name="business_id" value={businessId} />
        <input type="hidden" name="customer_id" value={customerId} />
        <input type="hidden" name="request_id" value={stableRequestId} />
        <input type="hidden" name="business_date" value={businessDate} />
        <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
          <div className="min-w-0">
            <label className="block text-sm font-semibold" htmlFor="tenant-customer-payment-amount">Amount received (₦)</label>
            <input id="tenant-customer-payment-amount" name="amount" type="number"
              inputMode="numeric" min={1} max={outstanding} step={1} required
              aria-describedby="tenant-customer-payment-limit"
              disabled={pending || state.saved} className="mt-1.5 min-h-11 w-full tabular-nums" />
            <p id="tenant-customer-payment-limit" className="mt-1.5 text-xs text-[var(--review-muted)]">
              Up to ₦{outstanding.toLocaleString("en-NG")}
            </p>
          </div>
          <div className="min-w-0">
            <label className="block text-sm font-semibold" htmlFor="tenant-customer-payment-method">Payment method</label>
            <select id="tenant-customer-payment-method" name="method" required
              disabled={pending || state.saved} defaultValue="cash" className="mt-1.5 min-h-11 w-full">
              <option value="cash">Cash</option>
              <option value="transfer">Bank transfer</option>
              <option value="pos">POS</option>
            </select>
          </div>
        </div>
        {state.message && (
          <div role={state.saved ? "status" : "alert"} className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm">
            <p className="font-semibold">{state.message}</p>
            {state.saved && (
              <>
                <p className="mt-2">Receipt: <strong>{state.receiptNumber}</strong></p>
                <p>Remaining debt: <strong>₦{state.owing?.toLocaleString("en-NG")}</strong></p>
                <p className="mt-2 text-xs text-[var(--review-muted)]">Refresh before recording another payment.</p>
              </>
            )}
          </div>
        )}
        {!state.saved && (
          <button type="submit" disabled={pending} className="primary min-h-12 w-full disabled:opacity-50">
            {pending ? "Recording payment…" : "Confirm payment"}
          </button>
        )}
        </form>
      </div>
    </div>
  );
}
