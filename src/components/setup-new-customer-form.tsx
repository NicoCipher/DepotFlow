"use client";

import { CustomerMatchPanel } from "@/components/customer-match-panel";
import { useCustomerMatchSuggestions } from "@/components/use-customer-match-suggestions";
import { useActionState, useCallback, useState, type ChangeEvent } from "react";
import {
  addBusinessCustomer,
  addCheckoutCustomer,
  type NewBusinessCustomerState,
} from "@/app/businesses/[businessId]/customers/actions";

import { CustomerIcon } from "./customer-icon";
import { emptyCustomer, type CustomerValues } from "@/domain/customers";

const initial: NewBusinessCustomerState = { message: "", saved: false };

/** Owner-only tenant customer record. No payment/debt fields;
 * those are separate audited steps after the identity is created.
 */
export function SetupNewCustomerForm({
  businessId, requestId, phoneOptional = false, onCheckoutPick, onCancel,
}: {
  businessId: string;
  requestId: string;
  phoneOptional?: boolean;
  onCheckoutPick?: (id: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [state, action, pending] = useActionState(onCheckoutPick ? addCheckoutCustomer : addBusinessCustomer, initial);
  const [changedSinceSubmit, setChangedSinceSubmit] = useState(false);
  const [differentCustomer, setDifferentCustomer] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const savedId = state.saved ? state.customerId : undefined;
  async function pickCustomer(id: string) {
    if (!onCheckoutPick || selecting || pending) return;
    setSelecting(true);
    setSelectionError("");
    try {
      await onCheckoutPick(id);
    } catch {
      setSelectionError("Couldn’t select this customer. Try again without creating another record.");
    } finally {
      setSelecting(false);
    }
  }
  const [values, setValues] = useState<CustomerValues>(emptyCustomer);
  const lookup = useCallback((form: FormData) => {
    form.set("business_id", businessId);
    form.set("request_id", requestId);
    return addBusinessCustomer(initial, form);
  }, [businessId, requestId]);
  const suggestions = useCustomerMatchSuggestions(values.name, values.phone, !pending && !savedId, lookup);
  const matches = pending ? undefined : (!changedSinceSubmit ? state.possibleMatches : undefined) ?? suggestions;
  const field = (name: keyof CustomerValues) => ({
    name, value: values[name], "aria-invalid": !!state.errors?.[name],
    "aria-describedby": state.errors?.[name] ? `setup-customer-${name}-error` : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setChangedSinceSubmit(true);
      setDifferentCustomer(false);
      const value = event.currentTarget.value;
      setValues(previous => ({ ...previous, [name]: value }));
    },
  });
  const error = (name: keyof CustomerValues) => state.errors?.[name] &&
    <p id={`setup-customer-${name}-error`} className="mt-1 text-sm font-semibold text-red-700">{state.errors[name]}</p>;
  return (
    <form id="add-customer" action={action} onSubmit={() => setChangedSinceSubmit(false)} noValidate className="scroll-mt-5 space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5">
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="request_id" value={requestId} />
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="person" className="size-5" /></span>
        <div><h2 className="font-extrabold">Add a customer</h2>
        <p className="mt-1 text-sm text-[var(--review-muted)]">{phoneOptional ? "Enter a name." : "Enter a name and phone number."}{!onCheckoutPick && " Old balances can be added separately."}</p></div>
      </div>
      {savedId ? (
        <>
          <p role="status" className="text-sm font-semibold">Customer saved.</p>
          <button type="button" className="primary min-h-12 w-full" disabled={selecting}
            onClick={() => void pickCustomer(savedId)}>{selecting ? "Opening sale…" : "Use customer and continue"}</button>
        </>
      ) : <>
      <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="block text-sm font-semibold" htmlFor="setup-customer-name">
          Customer name
        </label>
        <input id="setup-customer-name" {...field("name")} type="text" required
          maxLength={120} autoComplete="name" disabled={pending}
          placeholder="Customer's full name" className="mt-2 w-full" />
        {error("name")}
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="setup-customer-phone">
          Phone number{phoneOptional && " (optional)"}
        </label>
        <input id="setup-customer-phone" {...field("phone")} type="tel" required={!phoneOptional}
          maxLength={40} autoComplete="tel" disabled={pending}
          placeholder="080..." className="mt-2 w-full" />
        {error("phone")}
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
            <input id="setup-customer-business" {...field("business_name")}
              maxLength={160} disabled={pending} className="mt-1 w-full" />
        {error("business_name")}
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="setup-customer-address">
              Address
            </label>
            <textarea id="setup-customer-address" {...field("address")}
              rows={2} maxLength={500} disabled={pending}
              className="mt-1 w-full" />
        {error("address")}
          </div>
        </div>
      </details>
      {state.message && !matches && !changedSinceSubmit && (
        <p className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm" role="alert">
          {state.message}
        </p>
      )}
      {matches && <CustomerMatchPanel matches={matches} disabled={pending || selecting}
        acknowledged={differentCustomer} onAcknowledge={setDifferentCustomer}
        onPick={onCheckoutPick ? id => void pickCustomer(id) : undefined}
        hrefFor={id => `/businesses/${businessId}/customers/${id}/pay`}/>}
      <button className="primary min-h-12 w-full gap-2" type="submit"
        disabled={pending || selecting || (!!matches && !differentCustomer)}>
        {pending ? "Saving customer…" : matches ? "Save as a different customer" : "Save customer"} <CustomerIcon name="arrow" className="size-4"/>
      </button>
      </>}
      {selectionError && <p role="alert" className="text-sm text-red-700">{selectionError}</p>}
      {onCancel && <button type="button" disabled={pending || selecting}
        className="depot-flow-control min-h-11" onClick={onCancel}>Back to sale</button>}
    </form>
  );
}
