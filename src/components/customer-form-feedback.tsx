"use client";

import { useEffect, type RefObject } from "react";
import type { CustomerErrors, CustomerValues } from "@/domain/customers";

export function CustomerFormNotice({ title, message, tone = "error" }: {
  title: string;
  message: string;
  tone?: "error" | "warning" | "success";
}) {
  const colors = tone === "error" ? "border-red-200 bg-red-50 text-red-950"
    : tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-950"
    : "border-emerald-200 bg-emerald-50 text-emerald-950";
  return <div role={tone === "error" ? "alert" : "status"} className={`min-w-0 rounded-xl border px-3 py-2.5 text-sm leading-5 break-words ${colors}`}>
    <p className="font-bold">{title}</p>
    <p className="mt-0.5">{message}</p>
  </div>;
}

export function CustomerFieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} className="mt-1 text-sm font-semibold leading-5 break-words text-red-800">{message}</p>;
}

const fieldOrder = ["name", "phone", "business_name", "address"] as const satisfies readonly (keyof CustomerValues)[];

export function focusFirstCustomerError(form: HTMLFormElement | null, errors: CustomerErrors) {
  const name = fieldOrder.find(field => errors[field]);
  if (!name) return;
  const input = form?.elements.namedItem(name);
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
  const details = input.closest("details");
  if (details) details.open = true;
  input.focus({ preventScroll: true });
  input.scrollIntoView({ block: "nearest" });
}

/** Focus only when a failed submit produces errors, not while the user edits. */
export function useCustomerErrorFocus(
  form: RefObject<HTMLFormElement | null>,
  errors?: CustomerErrors,
  pending = false,
) {
  useEffect(() => {
    if (!pending && errors) focusFirstCustomerError(form.current, errors);
  }, [errors, form, pending]);
}
