"use client";

import { CustomerFormNotice } from "@/components/customer-form-feedback";
import { CustomerContactPicker } from "@/components/customer-contact-picker";

import { useActionState, useState } from "react";
import { linkWalkInCustomer } from "./actions";

type Choice = { id: string; name: string; phone: string | null };

export function CustomerLinkForm({ businessId, saleId, requestId, matches }: {
  businessId: string; saleId: string; requestId: string; matches: Choice[];
}) {
  const [message, action, pending] = useActionState(linkWalkInCustomer, "");
  const [attempt, setAttempt] = useState<"existing" | "new">();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const scope = <>
    <input type="hidden" name="businessId" value={businessId} />
    <input type="hidden" name="saleId" value={saleId} />
    <input type="hidden" name="requestId" value={requestId} />
  </>;
  const feedback = !pending && message && <CustomerFormNotice title="Couldn’t link the customer" message={message}/>;
  return <div className="space-y-3">
    {matches.length > 0 && <form action={action} onSubmit={() => setAttempt("existing")}>
      {scope}
      <fieldset disabled={pending} className="space-y-3 rounded-2xl border border-[var(--rule)] p-4">
        <legend className="px-1 text-sm font-bold">Matching customers</legend>
        {matches.map(customer => <label key={customer.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-[var(--rule)] px-3 py-2">
          <input type="radio" name="customerId" value={customer.id} required />
          <span className="min-w-0 break-words text-sm font-semibold">
            {customer.name}{customer.phone && <span className="block text-xs font-normal">{customer.phone}</span>}
          </span>
        </label>)}
        {attempt === "existing" && feedback}
        <button type="submit" className="primary min-h-12 w-full">{pending && attempt === "existing" ? "Saving…" : "Link customer"}</button>
      </fieldset>
    </form>}
    <details className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
      <summary className="cursor-pointer py-2 font-extrabold">Add a new customer</summary>
      <form action={action} onSubmit={() => setAttempt("new")}>
        {scope}
        <fieldset disabled={pending} className="mt-3 space-y-4">
          <CustomerContactPicker disabled={pending} onContact={details => {
            setName(details.name);
            setPhone(details.phone);
          }}/>
          <label className="block text-sm font-semibold">Name
            <input name="name" value={name} onChange={event => setName(event.target.value)} required maxLength={120} autoComplete="name" className="mt-1 min-h-12 w-full" />
          </label>
          <label className="block text-sm font-semibold">Phone number (optional)
            <input name="phone" value={phone} onChange={event => setPhone(event.target.value)} type="tel" maxLength={40} autoComplete="tel" className="mt-1 min-h-12 w-full" />
          </label>
          {attempt === "new" && feedback}
          <button type="submit" className="primary min-h-12 w-full">{pending && attempt === "new" ? "Saving…" : "Add and link customer"}</button>
        </fieldset>
      </form>
    </details>
  </div>;
}
