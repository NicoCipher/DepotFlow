"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { confirmBusinessReceiving, reviewBusinessReceiving } from "@/app/businesses/[businessId]/stock/receive/[productId]/actions";
import {
  keepBusinessReceivingUncertainty, unconfirmedBusinessReceiving,
  type BusinessReceivingSaveState, type ReceivingState,
} from "@/domain/receiving";
import { formatQuantity } from "@/domain/quantity";

const reviewInitial: ReceivingState = { crates: "", businessDate: "" };
const saveInitial: BusinessReceivingSaveState = { message: "", outcome: "idle" };

export function BusinessReceiveStockForm({
  businessId, productId, requestId, ownerId, businessDate, stock, empties, bottlesPerCrate,
}: {
  businessId: string;
  productId: string;
  requestId: string;
  ownerId: string;
  businessDate: string;
  stock: number;
  empties: number;
  bottlesPerCrate: number;
}) {
  const [stableRequestId, setStableRequestId] = useState(requestId);
  const [originalOwnerId] = useState(ownerId);
  const [crates, setCrates] = useState("");
  const [date, setDate] = useState(businessDate);
  const [editing, setEditing] = useState(false);
  const [review, reviewAction, reviewing] = useActionState(
    reviewBusinessReceiving.bind(null, businessId, productId), reviewInitial,
  );
  if (review.review && !editing && !reviewing) {
    return (
      <ConfirmBusinessReceiving
        businessId={businessId}
        productId={productId}
        requestId={stableRequestId}
        ownerId={originalOwnerId}
        review={review.review}
        onBack={() => {
          setStableRequestId(crypto.randomUUID());
          setEditing(true);
        }}
      />
    );
  }
  return (
    <form action={reviewAction} onSubmit={() => setEditing(false)} className="space-y-4 rounded-2xl border border-stone-200 p-4">
      <div className="rounded-xl bg-stone-50 p-3 text-sm">
        <p>Stock now: <strong>{formatQuantity(stock, bottlesPerCrate)}</strong></p>
        <p>Matching empty crates when opened: <strong>{empties.toLocaleString("en-NG")}</strong></p>
        <p id="business-receive-count-note" className="mt-1 text-stone-600">One matching empty crate is deducted for each full crate received.</p>
      </div>
      <label className="block text-sm font-semibold" htmlFor="business-receive-crates">
        Whole crates received
        <input id="business-receive-crates" name="crates" type="number"
          inputMode="numeric" min={1} step={1} required
          aria-describedby="business-receive-count-note" aria-invalid={review.field === "crates"}
          value={crates} readOnly={reviewing} onChange={(event) => setCrates(event.target.value)}
          className="mt-2 w-full" />
      </label>
      <label className="block text-sm font-semibold" htmlFor="business-receive-date">
        Business date
        <input id="business-receive-date" name="business_date" type="date"
          min="0001-01-01" max={businessDate} required value={date}
          readOnly={reviewing} onChange={(event) => setDate(event.target.value)}
          className="mt-2 w-full" />
      </label>
      {review.message && <p role="alert" className="rounded-xl bg-stone-100 p-3 text-sm">{review.message}</p>}
      <button type="submit" disabled={reviewing} className="primary min-h-12 w-full disabled:opacity-50">
        {reviewing ? "Checking stock…" : "Review received stock"}
      </button>
    </form>
  );
}

function ConfirmBusinessReceiving({
  businessId, productId, requestId, ownerId, review, onBack,
}: {
  businessId: string;
  productId: string;
  requestId: string;
  ownerId: string;
  review: NonNullable<ReceivingState["review"]>;
  onBack: () => void;
}) {
  const [state, action, pending] = useActionState(
    async (previous: BusinessReceivingSaveState, _form: FormData) => {
      void _form;
      try {
        return keepBusinessReceivingUncertainty(
          previous,
          await confirmBusinessReceiving(businessId, productId, requestId, ownerId, review),
        );
      } catch {
        // A response can disappear after the writer commits. Catch the
        // browser-side request failure and keep this exact review mounted.
        return unconfirmedBusinessReceiving();
      }
    },
    saveInitial,
  );
  const unconfirmed = state.outcome === "unconfirmed";
  return (
    <section className="space-y-4 rounded-2xl border border-stone-200 p-4">
      <h2 className="text-lg font-bold">Check what came in</h2>
      <dl className="space-y-2 text-sm">
        <div className="flex justify-between gap-3"><dt>Business date</dt><dd className="font-semibold">{review.businessDate}</dd></div>
        <div className="flex justify-between gap-3"><dt>Crates received</dt><dd className="font-semibold">{review.crates}</dd></div>
        <div className="flex justify-between gap-3"><dt>Stock before</dt><dd>{formatQuantity(review.stock, review.bottlesPerCrate)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Stock after</dt><dd className="font-semibold">{formatQuantity(review.stockAfter, review.bottlesPerCrate)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Empty crates before</dt><dd>{review.empties}</dd></div>
        <div className="flex justify-between gap-3"><dt>Empty crates after</dt><dd className="font-semibold">{review.emptiesAfter}</dd></div>
      </dl>
      {state.message && (
        <div role={state.outcome === "saved" ? "status" : "alert"} className="rounded-xl bg-stone-100 p-3 text-sm">
          <p className="font-semibold">{state.message}</p>
          {state.outcome === "saved" && (
            <>
              <p className="mt-2">Stock after this receipt: <strong>{state.stockAfter?.toLocaleString("en-NG")} bottles</strong></p>
              <p>Empty crates after this receipt: <strong>{state.emptiesAfter?.toLocaleString("en-NG")}</strong></p>
            </>
          )}
        </div>
      )}
      {state.outcome === "saved" ? (
        <Link href={`/businesses/${businessId}/stock`} className="primary inline-flex min-h-12 w-full items-center justify-center">
          Back to current stock
        </Link>
      ) : (
        <>
          {unconfirmed && (
            <>
              <p className="text-sm text-stone-700">
                Keep this tab open. If you leave or refresh, ask an authorized operator to verify the receipt before entering it again. Keep the request reference below.
              </p>
              <p className="break-all text-xs text-stone-600">Receipt request: {requestId}</p>
              {state.signIn && (
                <Link href="/sign-in?next=%2Fbusinesses" target="_blank" rel="noopener noreferrer" className="quiet-link">
                  Sign in in a new tab
                </Link>
              )}
            </>
          )}
          <button type="button" onClick={onBack} disabled={pending || unconfirmed} className="secondary min-h-11 w-full">
            {state.outcome === "rejected" ? "Review latest stock" : "Change amount"}
          </button>
          <button type="submit" form="business-receive-confirm-form"
            disabled={pending || state.outcome === "rejected"} className="primary min-h-12 w-full disabled:opacity-50">
            {pending ? "Saving receipt…" : unconfirmed ? "Retry same receipt" : "Save stock received"}
          </button>
          <form id="business-receive-confirm-form" action={action} />
        </>
      )}
    </section>
  );
}
