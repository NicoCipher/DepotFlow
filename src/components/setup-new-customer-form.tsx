"use client";

import { useActionState } from "react";
import {
  addBusinessCustomer,
  type NewBusinessCustomerState,
} from "@/app/businesses/[businessId]/customers/actions";

import { CustomerIcon } from "./customer-icon";

const initial: NewBusinessCustomerState = { message: "", saved: false };

/** Owner-only tenant customer record. No payment/debt fields;
 * those are separate audited steps after the identity is created.
 */
export function SetupNewCustomerForm({
  businessId, requestId,
}: {
  businessId: string;
  requestId: string;
}) {
  const [state, action, pending] = useActionState(addBusinessCustomer, initial);
  return (
    <form id="add-customer" action={action} className="scroll-mt-5 space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5">
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="request_id" value={requestId} />
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="person" className="size-5" /></span>
        <div><h2 className="font-extrabold">Add a customer</h2>
        <p className="mt-1 text-sm text-[var(--review-muted)]">Start with a name and phone number. Old balances are recorded separately.</p></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="block text-sm font-semibold" htmlFor="setup-customer-name">
          Customer name
        </label>
        <input id="setup-customer-name" name="name" type="text" required
          maxLength={120} autoComplete="name" disabled={pending}
          placeholder="Customer's full name" className="mt-2 w-full" />
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="setup-customer-phone">
          Phone number
        </label>
        <input id="setup-customer-phone" name="phone" type="tel" required
          maxLength={40} autoComplete="tel" disabled={pending}
          placeholder="080..." className="mt-2 w-full" />
      </div>
      </div>
      <details className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 py-2">
        <summary className="cursor-pointer text-sm font-semibold">
          More details (optional)
        </summary>
        <div className="mt-3 space-y-3">
          <div>
            <label className="block text-sm font-semibold" htmlFor="setup-customer-business">
              Customer business name
            </label>
            <input id="setup-customer-business" name="business_name"
              maxLength={160} disabled={pending} className="mt-1 w-full" />
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="setup-customer-address">
              Address
            </label>
            <textarea id="setup-customer-address" name="address"
              rows={2} maxLength={500} disabled={pending}
              className="mt-1 w-full" />
          </div>
        </div>
      </details>
      {state.message && (
        <p className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm" role="alert">
          {state.message}
        </p>
      )}
      <button className="primary min-h-12 w-full gap-2" type="submit" disabled={pending}>
        {pending ? "Saving customer…" : "Save customer"} <CustomerIcon name="arrow" className="size-4"/>
      </button>
    </form>
  );
}
