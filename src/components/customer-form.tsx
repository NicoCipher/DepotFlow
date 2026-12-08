"use client";

import Link from "next/link";
import { CustomerMatchPanel } from "@/components/customer-match-panel";
import { useActionState, useState } from "react";
import {
  addCustomer,
  addCustomerForSale,
  editCustomer,
} from "@/app/(shop)/customers/actions";
import {
  validateCustomer,
  type CustomerValues,
  type CustomerErrors,
  type CustomerFormState,
} from "@/domain/customers";

export function CustomerForm({
  id,
  initialValues,
  editing = false,
  onCreated,
  onCancel,
}: {
  id: string;
  initialValues: CustomerValues;
  editing?: boolean;
  onCreated?: (id: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState(initialValues);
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
              ? editCustomer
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
  const errors = { ...state.errors, ...clientErrors };
  const matches = changedSinceSubmit ? undefined : state.possibleMatches;
  function changeField(field: keyof CustomerValues, value: string) {
    setValues({ ...values, [field]: value });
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
  return (
    <form
      action={action}
      className="mt-7 space-y-5"
      onSubmit={(event) => {
        if (pending || selecting) {
          event.preventDefault();
          return;
        }
        setChangedSinceSubmit(false);
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        if (submitter?.getAttribute("value") === "check") {
          setClientErrors({});
          return;
        }
        const checked = validateCustomer(values);
        setClientErrors(checked.errors);
        if (!checked.valid) event.preventDefault();
      }}
    >
      {state.message && (
        <p role="alert" className="text-red-800">
          {state.message}
        </p>
      )}
      {(
        [
          ["name", "Name", 120, true, "name"],
          ["phone", "Phone", 40, true, "tel"],
          [
            "business_name",
            "Business name (optional)",
            160,
            false,
            "organization",
          ],
          ["address", "Address (optional)", 500, false, "street-address"],
        ] as const
      ).map(([field, label, maxLength, required, autoComplete]) => (
        <div key={field}>
          <label htmlFor={field}>{label}</label>
          {field === "address" ? (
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
              autoComplete={autoComplete}
              required={required}
              maxLength={maxLength}
              value={values[field]}
              readOnly={pending || Boolean(state.createdId)}
              aria-invalid={Boolean(errors[field])}
              aria-describedby={errors[field] ? `${field}-error` : undefined}
              onChange={(e) => {
                changeField(field, e.target.value);
                setClientErrors({ ...clientErrors, [field]: undefined });
              }}
            />
          )}
          {errors[field] && (
            <p
              id={`${field}-error`}
              role="alert"
              className="mt-2 text-sm text-red-800"
            >
              {errors[field]}
            </p>
          )}
        </div>
      ))}
      {state.matchCheckMessage && !changedSinceSubmit && <p role="status" className="text-sm">{state.matchCheckMessage}</p>}
      {matches && <CustomerMatchPanel matches={matches} disabled={pending || selecting}
        acknowledged={acknowledged} onAcknowledge={setAcknowledged}
        onPick={onCreated ? id => void pick(id) : undefined}
        hrefFor={id => `/customers/${id}`}/>}
      {selectionError && <p role="alert" className="text-sm text-red-800">{selectionError}</p>}
      <button className="primary w-full" disabled={pending || selecting || (!!matches && !acknowledged)}>
        {pending
          ? "Saving…"
          : state.createdId
            ? "Continue to sale"
            : editing
              ? "Save changes"
              : matches ? "Save as a different customer" : "Save Customer"}
      </button>
      {!editing && !state.createdId && <button type="submit" name="customer_intent" value="check" formNoValidate
        className="depot-flow-control min-h-11" disabled={pending || selecting}>Check for matches</button>}
      {onCancel ? (
        !state.createdId && (
          <button
            type="button"
            className="quiet-link block w-full text-center"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
        )
      ) : (
        <Link
          className="quiet-link block text-center"
          href={editing ? `/customers/${id}` : "/customers"}
        >
          Cancel
        </Link>
      )}
    </form>
  );
}
