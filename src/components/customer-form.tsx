"use client";

import { CustomerFieldError, CustomerFormNotice, focusFirstCustomerError, useCustomerErrorFocus } from "@/components/customer-form-feedback";
import { CustomerContactPicker } from "@/components/customer-contact-picker";

import Link from "next/link";
import { CheckoutCustomerField, quickCustomerInput } from "@/components/checkout-customer-fields";
import { CustomerIdentityFields } from "@/components/customer-identity-fields";
import { CustomerMatchPanel } from "@/components/customer-match-panel";
import { useCustomerMatchSuggestions } from "@/components/use-customer-match-suggestions";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import {
  addCustomer,
  addCustomerForSale,
  editCustomer,
} from "@/app/(shop)/customers/actions";
import {
  validateCustomer,
  type CustomerValues,
  type CustomerMatch,
  type CustomerErrors,
  type CustomerFormState,
} from "@/domain/customers";

export function CustomerForm({
  id,
  initialValues,
  editing = false,
  onCreated,
  onCancel,
  onCheckoutBusyChange,
  knownCustomers,
  editAction,
  editCancelHref,
  phoneOptional = false,
}: {
  id: string;
  initialValues: CustomerValues;
  editing?: boolean;
  editAction?: (id: string, previous: CustomerFormState, form: FormData) => Promise<CustomerFormState>;
  editCancelHref?: string;
  phoneOptional?: boolean;
  onCreated?: (id: string) => Promise<void>;
  onCancel?: () => void;
  onCheckoutBusyChange?: (busy: boolean) => void;
  knownCustomers?: readonly CustomerMatch[];
}) {
  const quickCheckout = !!onCreated && !editing;
  const [values, setValues] = useState(initialValues);
  const [activeField, setActiveField] = useState<"name" | "phone">("name");
  const [changedSinceSubmit, setChangedSinceSubmit] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [clientErrors, setClientErrors] = useState<CustomerErrors>({});
  const [state, action, pending] = useActionState(
    async (
      previous: CustomerFormState,
      formData: FormData,
    ): Promise<CustomerFormState> => {
      const result = previous.createdId
        ? previous
        : await (
            editing
              ? (editAction ?? editCustomer)
              : onCreated
                ? addCustomerForSale
                : addCustomer
          )(id, previous, formData);
      if (result.createdId && onCreated) {
        try {
          await onCreated(result.createdId);
        } catch {
          return {
            ...result,
            message:
              "Customer saved. Could not return to the sale. Try Continue to sale again.",
          };
        }
      }
      return result;
    },
    { values: initialValues, errors: {} } as CustomerFormState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const serverErrors = changedSinceSubmit ? undefined : state.errors;
  const errors = { ...serverErrors, ...clientErrors };
  useCustomerErrorFocus(formRef, serverErrors, pending);
  const lookup = useCallback((form: FormData) =>
    addCustomer(id, { values: initialValues, errors: {} }, form), [id, initialValues]);
  const { suggestions, checking } = useCustomerMatchSuggestions(values.name, values.phone, !editing && !pending && !state.createdId, lookup, knownCustomers);
  const matches = pending ? undefined : (!changedSinceSubmit ? state.possibleMatches : undefined) ?? suggestions;
  const hasExactMatch = matches?.some(customer => !customer.close) ?? false;
  function changeField(field: keyof CustomerValues, value: string) {
    setValues(previous => ({ ...previous, [field]: value }));
    setClientErrors(previous => ({ ...previous, [field]: undefined }));
    setAcknowledged(false);
    setChangedSinceSubmit(true);
  }
  async function pick(id: string) {
    if (!onCreated || selecting) return;
    setSelecting(true);
    setSelectionError("");
    try { await onCreated(id); }
    catch { setSelectionError("Couldn’t open this customer. Try again without creating another record."); }
    finally { setSelecting(false); }
  }
  useEffect(() => {
    onCheckoutBusyChange?.(pending || selecting || !!state.createdId);
  }, [onCheckoutBusyChange, pending, selecting, state.createdId]);

  return (
    <form
      ref={formRef}
      noValidate
      action={action}
      className={quickCheckout ? "mx-auto w-full space-y-2.5 pb-3" : editing ? "mt-7 space-y-5" : "mt-4 space-y-3.5 pb-[var(--customer-keyboard-space,0px)]"}
      onSubmit={(event) => {
        if (pending || selecting) {
          event.preventDefault();
          return;
        }
        if (state.createdId) return;
        const checked = validateCustomer(values, { phoneOptional });
        setClientErrors(checked.errors);
        if (!checked.valid) {
          event.preventDefault();
          setChangedSinceSubmit(true);
          focusFirstCustomerError(event.currentTarget, checked.errors);
          return;
        }
        setChangedSinceSubmit(false);
      }}
    >
      {(() => {
        const fields = [
          ["name", "Name", 120, true, "name"],
          ["phone", "Phone", 40, !phoneOptional, "tel"],
          [
            "business_name",
            "Business name (optional)",
            160,
            false,
            "organization",
          ],
          ["address", "Address (optional)", 500, false, "street-address"],
        ] as const;
        const renderField = ([field, label, maxLength, required, autoComplete]: typeof fields[number]) => {
          const input = field === "address" ? (
            <textarea
              id={field}
              name={field}
              rows={3}
              maxLength={maxLength}
              autoComplete={autoComplete}
              value={values[field]}
              readOnly={pending || Boolean(state.createdId)}
              aria-invalid={Boolean(errors[field])}
              aria-describedby={errors[field] ? `${field}-error` : undefined}
              onChange={(e) =>
                changeField(field, e.target.value)
              }
            />
          ) : (
            <input
              id={field}
              name={field}
              type={field === "phone" ? "tel" : "text"}
              onFocus={() => { if (field === "name" || field === "phone") setActiveField(field); }}
              autoComplete={autoComplete}
              required={required}
              className={quickCheckout ? quickCustomerInput : undefined}
              placeholder={quickCheckout ? (field==="phone" ? "080..." : "Full name") : undefined}
              maxLength={maxLength}
              value={values[field]}
              readOnly={pending || Boolean(state.createdId)}
              aria-invalid={Boolean(errors[field])}
              aria-describedby={errors[field] ? `${field}-error` : undefined}
              onChange={(e) => changeField(field, e.target.value)}
            />
          );
          const feedback = <CustomerFieldError id={`${field}-error`} message={errors[field]}/>;
          return quickCheckout
            ? <CheckoutCustomerField key={field} id={field} label={field==="phone" ? "Phone number" : "Customer name"} icon={field==="phone"?"phone":"person"} feedback={feedback}>{input}</CheckoutCustomerField>
            : <div key={field}><label htmlFor={field}>{label}</label>{input}{feedback}</div>;
        };
        if (editing) return fields.map(renderField);
        return <>
          {!state.createdId && <CustomerContactPicker disabled={pending || selecting} onContact={details => {
            setValues(previous => ({ ...previous, ...details }));
            setAcknowledged(false);
            setChangedSinceSubmit(true);
            setClientErrors(previous => ({ ...previous, name: undefined, phone: undefined }));
          }}/>}
          <CustomerIdentityFields active={activeField} inputId={activeField}
            nameField={renderField(fields[0])} phoneField={renderField(fields[1])}
            feedback={matches?.length ? <CustomerMatchPanel matches={matches} disabled={pending || selecting}
              acknowledged={acknowledged} onAcknowledge={setAcknowledged}
              onPick={onCreated ? id => void pick(id) : undefined}
              hrefFor={id => `/customers/${id}`}/> :
              checking ? <p role="status" className="text-xs text-[var(--review-muted)]">Checking existing customers…</p> : null}/>
          {!quickCheckout && <details>
            <summary className="customer-extra-summary">More details (optional)</summary>
            <div className="mt-2 space-y-3">{fields.slice(2).map(renderField)}</div>
          </details>}
        </>;
      })()}
      {!pending && !changedSinceSubmit && state.message && !Object.values(errors).some(Boolean) &&
        <CustomerFormNotice title={state.createdId ? "Customer saved" : "Couldn’t complete the save"} message={state.message}/>}
      {selectionError && <CustomerFormNotice title="Can’t open this customer" message={selectionError}/>}
      <button className={hasExactMatch && !acknowledged ? "customer-save-waiting w-full" : quickCheckout ? "primary w-full !min-h-11 !py-1.5 text-sm" : "primary w-full"} disabled={pending || selecting || (hasExactMatch && !acknowledged)}>
        {pending
          ? "Saving…"
          : state.createdId
            ? "Continue to sale"
            : editing
              ? "Save changes"
              : hasExactMatch ? "Save as a different customer" : quickCheckout ? "Save customer" : "Save Customer"}
      </button>
      {!quickCheckout && (onCancel ? (
        !state.createdId && (
          <button
            type="button"
            className="depot-flow-control"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
        )
      ) : (
        <Link
          className="depot-flow-control"
          href={editing ? (editCancelHref ?? `/customers/${id}`) : "/customers"}
        >
          Cancel
        </Link>
      ))}
    </form>
  );
}
