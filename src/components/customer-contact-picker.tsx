"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { readCustomerContact, type DeviceContact } from "@/domain/customer-contact";
import { CustomerFormNotice } from "./customer-form-feedback";
import { CustomerIcon } from "./customer-icon";

type ContactPicker = {
  select: (properties: ("name" | "tel")[], options: { multiple: boolean }) => Promise<DeviceContact[]>;
};

function devicePicker() {
  if (typeof window === "undefined" || !window.isSecureContext || window.top !== window) return undefined;
  const contacts = (window.navigator as Navigator & { contacts?: ContactPicker }).contacts;
  return typeof contacts?.select === "function" ? contacts : undefined;
}

const subscribe = () => () => {};
const clientSnapshot = () => !!devicePicker();
const serverSnapshot = () => false;

export function CustomerContactPicker({ disabled, onContact }: {
  disabled?: boolean;
  onContact: (details: { name: string; phone: string }) => void;
}) {
  const supported = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const disabledRef = useRef(disabled);
  const pickingRef = useRef(false);
  const [picking, setPicking] = useState(false);
  const [options, setOptions] = useState<ReturnType<typeof readCustomerContact>>(null);
  const [feedback, setFeedback] = useState<"empty" | "unavailable" | null>(null);

  // The mobile picker returns asynchronously and a save may have started in the meantime.
  useEffect(() => { disabledRef.current = disabled; }, [disabled]);

  async function pick() {
    const picker = devicePicker();
    if (!picker || pickingRef.current || disabled) return;
    pickingRef.current = true;
    setPicking(true);
    setFeedback(null);
    setOptions(null);
    try {
      // Call directly during the tap; contact access requires a fresh user gesture.
      const [selected] = await picker.select(["name", "tel"], { multiple: false });
      if (!selected || disabledRef.current) return;
      const fields = readCustomerContact(selected);
      if (!fields) {
        setFeedback("empty");
      } else if (fields.phones.length > 1) {
        setOptions(fields);
      } else {
        onContact({ name: fields.name, phone: fields.phones[0] ?? "" });
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        if (!disabledRef.current) setFeedback("unavailable");
      }
    } finally {
      pickingRef.current = false;
      setPicking(false);
    }
  }

  if (!supported) return null;
  return <div className="space-y-2">
    <button type="button" className="secondary inline-flex min-h-11 items-center gap-2 px-3 text-sm"
      disabled={disabled || picking} onClick={() => void pick()}>
      <CustomerIcon name="phone" className="size-4 shrink-0" /> Add from contacts
    </button>
    {!disabled && feedback && <CustomerFormNotice tone="warning"
      title={feedback === "empty" ? "No contact details shared" : "Couldn’t open contacts"}
      message={feedback === "empty" ? "Try another contact or enter the details below." : "Try again or enter the details below."}/>}
    {options && <div role="group" aria-label="Choose a phone number" className="flex flex-wrap items-center gap-2">
      <p className="w-full text-sm font-semibold">Choose a phone number</p>
      {options.phones.map(phone => <button key={phone} type="button" disabled={disabled}
        className="secondary min-h-11 px-3 text-sm" onClick={() => {
          onContact({ name: options.name, phone });
          setOptions(null);
        }}>{phone}</button>)}
      <button type="button" className="min-h-11 px-3 text-sm" onClick={() => setOptions(null)}>Cancel</button>
    </div>}
  </div>;
}
