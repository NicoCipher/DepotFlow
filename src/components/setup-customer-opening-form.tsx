"use client";

import { useActionState, useState } from "react";
import {
  saveCustomerOpening, type CustomerOpeningState,
} from "@/app/businesses/[businessId]/customers/[customerId]/opening/actions";

import { CustomerIcon } from "./customer-icon";

type Item = { type: string; name: string };
type Entry = { type: string; quantity: string };
const initial: CustomerOpeningState = { message: "" };

function OwedTypes({
  label, options, entries, onChange, disabled,
}: {
  label: string;
  disabled: boolean;
  options: Item[];
  entries: Entry[];
  onChange: (next: Entry[]) => void;
}) {
  const unused = options.filter((o) =>
    !entries.some((row) => row.type === o.type));
  const key = label === "Empty crates" ? "crate" : "bottle";
  return (
    <div className="space-y-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3">
      <h4 className="flex items-center gap-2 text-sm font-semibold">
        <CustomerIcon name={key} className="size-4" /> {label}
      </h4>
      {!options.length && <p className="text-sm text-[var(--review-muted)]">No verified {key} types for customer balances yet.</p>}
      {entries.map((row, i) => (
        <div className="flex flex-wrap items-center gap-2" key={i}>
          <label className="sr-only" htmlFor={`owed-${key}-type-${i}`}>
            Choose {label.toLowerCase()} type
          </label>
          <select id={`owed-${key}-type-${i}`} required disabled={disabled}
            value={row.type} className="min-w-36 flex-1"
            onChange={(e) => onChange(entries.map((item, j) =>
              j === i ? { ...item, type: e.target.value } : item))}>
            <option value="">Choose exact type</option>
            {options.filter((o) => o.type === row.type ||
              !entries.some((other, j) => j !== i && other.type === o.type))
              .map((item) => (
                <option key={item.type} value={item.type}>{item.name}</option>
              ))}
          </select>
          <label className="sr-only" htmlFor={`owed-${key}-quantity-${i}`}>
            Quantity owed
          </label>
          <input id={`owed-${key}-quantity-${i}`} type="number"
            inputMode="numeric" min={1} step={1} required disabled={disabled}
            className="w-20 shrink-0"
            value={row.quantity}
            onChange={(e) => onChange(entries.map((current, j) =>
              j === i ? { ...current, quantity: e.target.value } : current))} />
          <button type="button" className="secondary min-h-10 px-2 text-xs" disabled={disabled}
            onClick={() => onChange(entries.filter((_, j) => j !== i))}
            aria-label={`Remove ${label.toLowerCase()} entry`}>Remove</button>
        </div>
      ))}
      {options.length>0&&<button type="button" className="depot-flow-control min-h-11 text-sm"
        disabled={disabled || !unused.length} onClick={() => onChange([...entries, { type: "", quantity: "" }])}>
        {unused.length ? `+ Add ${label.toLowerCase()}` : "All types selected"}
      </button>}
    </div>
  );
}

/** Financial opening entries are not today’s transactions. They are
 * historical numbers and customer container obligations recorded once.
 */
export function SetupCustomerOpeningForm({
  businessId, customerId, requestId, businessDate, crates, bottleTypes,
}: {
  businessId: string;
  customerId: string;
  requestId: string;
  businessDate: string;
  crates: Item[];
  bottleTypes: Item[];
}) {
  // A retried financial opening is immutable, including its effective
  // Lagos date; keep both values even when the server rerenders this form.
  const [originalRequestId] = useState(requestId);
  const [originalBusinessDate] = useState(businessDate);
  const [crateEntries, setCrateEntries] = useState<Entry[]>([]);
  const [bottleEntries, setBottleEntries] = useState<Entry[]>([]);
  // React resets uncontrolled form fields when a server action returns;
  // keep the entire reviewed opening together even if it was not saved.
  const [oldDebt, setOldDebt] = useState("");
  const [deposit, setDeposit] = useState("");
  const [note, setNote] = useState("");
  const [state, action, pending] = useActionState(
    (previous: CustomerOpeningState, submitted: FormData) => {
      // A form reset must not change the original request or its exact date.
      // Restore these from this draft before calling the existing server action.
      submitted.set("business_id", businessId);
      submitted.set("customer_id", customerId);
      submitted.set("request_id", originalRequestId);
      submitted.set("business_date", originalBusinessDate);
      submitted.set("crates", JSON.stringify(crateEntries.map(x => ({ type:x.type, quantity:Number(x.quantity) }))));
      submitted.set("bottles", JSON.stringify(bottleEntries.map(x => ({ type:x.type, quantity:Number(x.quantity) }))));
      return saveCustomerOpening(previous, submitted);
    }, initial,
  );

  const [confirmed,setConfirmed]=useState(false);
  const missingTypes=crates.length===0||bottleTypes.length===0;
  const card="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5";
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="business_id" defaultValue={businessId} />
      <input type="hidden" name="customer_id" defaultValue={customerId} />
      <input type="hidden" name="request_id" defaultValue={originalRequestId} />
      <input type="hidden" name="business_date" defaultValue={originalBusinessDate} />
      <input type="hidden" name="crates"
        value={JSON.stringify(crateEntries.map((x) =>
          ({ type: x.type, quantity: Number(x.quantity) })))} />
      <input type="hidden" name="bottles"
        value={JSON.stringify(bottleEntries.map((x) =>
          ({ type: x.type, quantity: Number(x.quantity) })))} />

      <section aria-label="Money balances" className={card}>
        <h2 className="flex items-center gap-2 text-base font-extrabold"><CustomerIcon name="money" className="size-5" /> Money balances</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="customer-opening-debt" className="block text-sm font-semibold">Customer owes depot (₦)</label>
            <p id="customer-opening-debt-help" className="text-xs text-[var(--review-muted)]">Unpaid sales from before DepotFlow.</p>
            <input id="customer-opening-debt" name="old_debt" type="number" inputMode="numeric" min={0} step={1} required
              aria-describedby="customer-opening-debt-help" placeholder="Enter amount" className="w-full" disabled={pending}
              value={oldDebt} onChange={event=>setOldDebt(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="customer-opening-held" className="block text-sm font-semibold">Refundable deposit held (₦)</label>
            <p id="customer-opening-held-help" className="text-xs text-[var(--review-muted)]">Deposit money you still hold for this customer.</p>
            <input id="customer-opening-held" name="refundable_deposit" type="number" inputMode="numeric" min={0} step={1} required
              aria-describedby="customer-opening-held-help" placeholder="Enter amount" className="w-full" disabled={pending}
              value={deposit} onChange={event=>setDeposit(event.target.value)} />
          </div>
        </div>
        <p className="text-xs text-[var(--review-muted)]">Enter 0 only after checking there is no amount.</p>
      </section>
      <section aria-label="Empties owed" className={card}>
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-extrabold"><CustomerIcon name="crate" className="size-5"/> Empties owed</h2>
          <p className="text-sm text-[var(--review-muted)]">Count only crates and bottles still with the customer. Use the exact type.</p>
        </div>
        {missingTypes&&<p className="rounded-xl border border-amber-600/60 p-3 text-sm">
          {crates.length||bottleTypes.length?"Some empties aren’t set up for customer balances yet. ":"Crate and bottle types aren’t set up for customer balances yet. "}
          If the customer owes a type you can’t choose, don’t confirm.
        </p>}
        {(crates.length>0||bottleTypes.length>0)&&<div className="grid gap-3 sm:grid-cols-2">
          {crates.length>0&&<OwedTypes label="Empty crates" options={crates} entries={crateEntries} onChange={setCrateEntries} disabled={pending} />}
          {bottleTypes.length>0&&<OwedTypes label="Empty bottles" options={bottleTypes} entries={bottleEntries} onChange={setBottleEntries} disabled={pending} />}
        </div>}
      </section>
      <section aria-label="Confirm before saving" className={card}>
        <h2 className="flex items-center gap-2 text-base font-extrabold"><CustomerIcon name="clipboard" className="size-5"/> Check before saving</h2>
        <p className="text-sm">This saves once. If the depot owes the customer money other than a refundable deposit, this form cannot record it. Leave the opening unconfirmed.</p>
        <p className="text-xs text-[var(--review-muted)]">Nothing to record? Confirm the customer’s history during the final owner review instead.</p>
        <label htmlFor="customer-opening-note" className="block text-sm font-semibold">Source or note <span className="font-normal text-[var(--review-muted)]">(optional)</span></label>
        <input id="customer-opening-note" name="note" maxLength={300} className="w-full" placeholder="e.g. Previous notebook balance" disabled={pending}
          value={note} onChange={event=>setNote(event.target.value)} />
        <label className="min-h-12 items-start gap-3 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm leading-5" style={{display:"flex"}}>
          <input type="checkbox" name="confirmed" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-emerald-700" disabled={pending} />
          <span>I checked these previous balances. Nothing is missing from this entry.</span>
        </label>
        {state.message&&<div className="space-y-2 rounded-xl border border-amber-600/60 p-3 text-sm">
          <p role="alert">{state.message}</p>
          {state.unconfirmed&&<>
            <a className="quiet-link inline-flex min-h-11 items-center" href={`/businesses/${businessId}/customers/${customerId}/opening`} target="_blank" rel="noopener noreferrer">
              Check saved opening
            </a>
            <p className="text-xs text-[var(--review-muted)]">Opens the saved opening in a new tab. Your entered amounts stay here.</p>
          </>}
        </div>}
        <button type="submit" className="primary min-h-12 w-full gap-2" disabled={pending||!confirmed}>
          {pending?"Recording opening balances…":"Confirm opening balances"} <CustomerIcon name="check" className="size-4"/>
        </button>
      </section>
    </form>
  );
}
