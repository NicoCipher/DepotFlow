"use client";

import { CustomerFieldError, CustomerFormNotice, useCustomerErrorFocus } from "@/components/customer-form-feedback";
import { CustomerContactPicker } from "@/components/customer-contact-picker";

import { CheckoutCustomerField, quickCustomerInput } from "@/components/checkout-customer-fields";
import { CustomerIdentityFields } from "@/components/customer-identity-fields";
import { CustomerMatchPanel } from "@/components/customer-match-panel";
import { useCustomerMatchSuggestions } from "@/components/use-customer-match-suggestions";
import { useActionState, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  addBusinessCustomer,
  addCheckoutCustomer,
  type NewBusinessCustomerState,
} from "@/app/businesses/[businessId]/customers/actions";

import { CustomerIcon } from "./customer-icon";
import { emptyCustomer, type CustomerValues, type CustomerMatch } from "@/domain/customers";

const initial: NewBusinessCustomerState = { message: "", saved: false };

/** Owner-only tenant customer record. No payment/debt fields;
 * those are separate audited steps after the identity is created.
 */
export function SetupNewCustomerForm({
  businessId, requestId, phoneOptional = false, onCheckoutPick, onCancel, knownCustomers, onCheckoutBusyChange,
}: {
  businessId: string;
  requestId: string;
  phoneOptional?: boolean;
  onCheckoutPick?: (id: string) => Promise<void>;
  onCancel?: () => void;
  onCheckoutBusyChange?: (busy: boolean) => void;
  knownCustomers?: readonly CustomerMatch[];
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(onCheckoutPick ? addCheckoutCustomer : addBusinessCustomer, initial);
  const [activeField, setActiveField] = useState<"name" | "phone">("name");
  const [changedSinceSubmit, setChangedSinceSubmit] = useState(false);
  const [differentCustomer, setDifferentCustomer] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const savedId = state.saved ? state.customerId : undefined;
  const quickCheckout = !!onCheckoutPick;
  const visibleErrors = !pending && !changedSinceSubmit ? state.errors : undefined;
  useCustomerErrorFocus(formRef, visibleErrors, pending);
  useEffect(() => {
    onCheckoutBusyChange?.(pending || selecting);
  }, [onCheckoutBusyChange, pending, selecting]);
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
  const { suggestions, checking } = useCustomerMatchSuggestions(values.name, values.phone, !pending && !savedId, lookup, knownCustomers);
  const matches = pending ? undefined : (!changedSinceSubmit ? state.possibleMatches : undefined) ?? suggestions;
  const hasExactMatch = matches?.some(customer => !customer.close) ?? false;
  const field = (name: keyof CustomerValues) => ({
    name, value: values[name], "aria-invalid": !!visibleErrors?.[name],
    "aria-describedby": visibleErrors?.[name] ? `setup-customer-${name}-error` : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setChangedSinceSubmit(true);
      setDifferentCustomer(false);
      const value = event.currentTarget.value;
      setValues(previous => ({ ...previous, [name]: value }));
    },
  });
  const error = (name: keyof CustomerValues) =>
    <CustomerFieldError id={`setup-customer-${name}-error`} message={visibleErrors?.[name]}/>;
  const nameInput = <input id="setup-customer-name" {...field("name")} type="text" required
    maxLength={120} autoComplete="name" disabled={pending} onFocus={()=>setActiveField("name")}
    className={quickCheckout ? quickCustomerInput : undefined} placeholder={quickCheckout ? "Full name" : "Customer's full name"}/>;
  const phoneInput = <input id="setup-customer-phone" {...field("phone")} type="tel" required={!phoneOptional}
    maxLength={40} autoComplete="tel" disabled={pending} onFocus={()=>setActiveField("phone")}
    className={quickCheckout ? quickCustomerInput : undefined} placeholder="080..."/>;
  return (
    <form ref={formRef} id="add-customer" action={action} onSubmit={() => setChangedSinceSubmit(false)} noValidate className={`mx-auto w-full scroll-mt-5 ${quickCheckout ? "space-y-2.5 pb-3" : "max-w-2xl space-y-3.5 pb-[calc(1rem_+_var(--customer-keyboard-space,0px))]"}`}>
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="request_id" value={requestId} />
      {!quickCheckout && <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-xl font-extrabold tracking-tight">Add a customer</h2>
        {onCancel && <button type="button" disabled={pending || selecting}
          className="depot-flow-control" onClick={onCancel}><span aria-hidden="true">←</span> Back to sale</button>}
      </div>}
      {savedId ? (
        <>
          <p role="status" className="text-sm font-semibold">Customer saved.</p>
          <button type="button" className="primary min-h-12 w-full" disabled={selecting}
            onClick={() => void pickCustomer(savedId)}>{selecting ? "Opening sale…" : "Use customer and continue"}</button>
        </>
      ) : <>
      <CustomerContactPicker disabled={pending || selecting} onContact={details => {
        setChangedSinceSubmit(true);
        setDifferentCustomer(false);
        setValues(previous => ({ ...previous, ...details }));
      }}/>
      <CustomerIdentityFields active={activeField} inputId={`setup-customer-${activeField}`}
        nameField={quickCheckout
          ? <CheckoutCustomerField id="setup-customer-name" label="Customer name" icon="person" feedback={error("name")}>{nameInput}</CheckoutCustomerField>
          : <><label className="block text-sm font-semibold" htmlFor="setup-customer-name">Customer name</label>{nameInput}{error("name")}</>}
        phoneField={quickCheckout
          ? <CheckoutCustomerField id="setup-customer-phone" label="Phone number" icon="phone" feedback={error("phone")}>{phoneInput}</CheckoutCustomerField>
          : <><label className="block text-sm font-semibold" htmlFor="setup-customer-phone">Phone number</label>{phoneInput}{error("phone")}</>}
        feedback={matches?.length ? <CustomerMatchPanel matches={matches} disabled={pending || selecting}
          acknowledged={differentCustomer} onAcknowledge={setDifferentCustomer}
          onPick={onCheckoutPick ? id => void pickCustomer(id) : undefined}
          hrefFor={id => `/businesses/${businessId}/customers/${id}/pay`}/> :
          checking ? <p role="status" className="text-xs text-[var(--review-muted)]">Checking existing customers…</p> : null}/>
      {!quickCheckout && <details>
        <summary className="customer-extra-summary">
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
      </details>}
      {!pending && !changedSinceSubmit && state.message && !Object.values(visibleErrors ?? {}).some(Boolean) &&
        <CustomerFormNotice title="Couldn’t complete the save" message={state.message}/>}
      <button className={hasExactMatch && !differentCustomer ? "customer-save-waiting w-full" : quickCheckout ? "primary w-full gap-2 !min-h-11 !py-1.5 text-sm" : "primary min-h-12 w-full gap-2"} type="submit"
        disabled={pending || selecting || (!!hasExactMatch && !differentCustomer)}>
        {pending ? "Saving customer…" : hasExactMatch ? "Save as a different customer" : "Save customer"} <CustomerIcon name="arrow" className="size-4"/>
      </button>
      </>}
      {selectionError && <CustomerFormNotice title="Can’t open this customer" message={selectionError}/>}
    </form>
  );
}
