"use client";

import { useActionState, useState } from "react";
import { recordBroughtForward } from "./brought-forward-action";

export function BroughtForwardForm({ businessId, customerId, requestId, today }: {
  businessId: string; customerId: string; requestId: string; today: string;
}) {
  const [state, action, pending] = useActionState(recordBroughtForward, { message: "", saved: false });
  const [amount,setAmount] = useState("");
  const [date,setDate] = useState("");
  const [note,setNote] = useState("");
  const [confirm,setConfirm] = useState(false);
  if (state.saved) return <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">{state.message}</p>;
  return <details className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
    <summary className="cursor-pointer py-2 font-extrabold">Record old balance</summary>
    <p className="text-sm text-[var(--review-muted)]">Only enter money already owed before this customer’s first DepotFlow sale.</p>
    <form action={action} className="mt-3">
      <input type="hidden" name="businessId" value={businessId} />
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="requestId" value={requestId} />
      <fieldset disabled={pending} className="space-y-4">
        <label className="block text-sm font-semibold">Old balance (₦)
          <input name="amount" value={amount} onChange={e=>setAmount(e.target.value)} inputMode="numeric" pattern="[0-9]+" maxLength={10} required className="mt-1 min-h-12 w-full" />
        </label>
        <label className="block text-sm font-semibold">Balance date
          <input name="businessDate" type="date" min="2000-01-01" max={today} value={date} onChange={e=>setDate(e.target.value)} required className="mt-1 min-h-12 w-full" />
        </label>
        <label className="block text-sm font-semibold">Where is it recorded?
          <input name="note" value={note} onChange={e=>setNote(e.target.value)} maxLength={300} placeholder="e.g. Shop stock book, 7 Dec" required className="mt-1 min-h-12 w-full" />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="confirmed" checked={confirm} onChange={e=>setConfirm(e.target.checked)} required />
          I checked it isn’t already recorded in DepotFlow.
        </label>
        {state.message && <p role="alert" className="text-sm font-semibold text-amber-900">{state.message}</p>}
        <button type="submit" className="primary min-h-12 w-full">{pending ? "Saving…" : "Save old balance"}</button>
      </fieldset>
    </form>
  </details>;
}
