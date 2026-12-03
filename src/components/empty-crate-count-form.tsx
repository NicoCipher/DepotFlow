"use client";
import { SessionRecoveryLink } from "./session-recovery-link";
import { ReviewSaveActions } from "./review-save-actions";
import { useActionState, useState } from "react";
import Link from "next/link";
import {
  reviewEmptyCrateCount,
  confirmEmptyCrateCount,
} from "@/app/(shop)/empty-crates/count/actions";
import { emptyCrateHistoryPath, emptyCrateQuantity, emptyCrateSaveError, type EmptyCrateCountState, type EmptyCrateSaveState } from "@/domain/empty-crates";

function ConfirmEmptyCrateCount({
  crateTypeId,
  requestId,
  review,
  onBack,
}: {
  crateTypeId: string;
  requestId: string;
  review: NonNullable<EmptyCrateCountState["review"]>;
  onBack: () => void;
}) {
  const [state, action, pending] = useActionState<EmptyCrateSaveState, FormData>(
    async () => {
      try {
        return await confirmEmptyCrateCount(crateTypeId, requestId, review);
      } catch {
        // A dropped browser response can happen after the server commits.
        // Keep this review and request ID instead of unmounting the form.
        return emptyCrateSaveError();
      }
    },
    { message: "" },
  );
  return (
    <form action={action} className="mt-6 space-y-5">
      <h2 className="text-xl font-semibold">Check the current count</h2>
      <dl className="review-list">
        <div>
          <dt>Business date</dt>
          <dd>{review.businessDate}</dd>
        </div>
        <div>
          <dt>Previously recorded</dt>
          <dd>{emptyCrateQuantity(review.previousQuantity)}</dd>
        </div>
        <div>
          <dt>Counted in the shop</dt>
          <dd className="font-semibold">
            {emptyCrateQuantity(review.quantity)}
          </dd>
        </div>
      </dl>
      <p>This replaces the recorded empty-crate count for this exact type.</p>
      {state.checkHistory && (
        <Link href={emptyCrateHistoryPath(review.businessDate)} target="_blank" rel="noopener noreferrer"
          className="quiet-link inline-flex min-h-11 items-center">
          Check empty crate history (opens in a new tab)
        </Link>
      )}
      <ReviewSaveActions message={state.message} pending={pending} retryable={state.retryable}
        saveBlocked={Boolean(state.message) && !state.retryable}
        changeBlocked={state.checkHistory || state.accessDenied}
        saveLabel="Save Current Count" retryLabel="Retry same count" changeLabel="Change count" onBack={onBack} />
    </form>
  );
}
export function EmptyCrateCountForm({
  crateTypeId,
  requestId,
}: {
  crateTypeId: string;
  requestId: string;
}) {
  const [submissionId, setSubmissionId] = useState(requestId);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({
    quantity: "",
    businessDate: new Date().toLocaleDateString("sv-SE"),
  });
  const [state, action, pending] = useActionState(
    reviewEmptyCrateCount.bind(null, crateTypeId),
    { ...values } as EmptyCrateCountState,
  );
  if (state.review && !editing && !pending)
    return (
      <ConfirmEmptyCrateCount
        crateTypeId={crateTypeId}
        requestId={submissionId}
        review={state.review}
        onBack={() => { setSubmissionId(crypto.randomUUID()); setEditing(true); }}
      />
    );
  return (
    <form
      action={action}
      className="mt-6 space-y-5"
      onSubmit={() => setEditing(false)}
    >
      <div>
        <label htmlFor="quantity">Empty crates in the shop</label>
        <input
          id="quantity"
          name="quantity"
          inputMode="numeric"
          pattern="[0-9]+"
          maxLength={10}
          required
          value={values.quantity}
          readOnly={pending}
          aria-invalid={state.field === "quantity"}
          onChange={(e) => setValues({ ...values, quantity: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor="businessDate">Business date</label>
        <input
          id="businessDate"
          name="businessDate"
          type="date"
          min="0001-01-01"
          max="9999-12-31"
          required
          value={values.businessDate}
          readOnly={pending}
          aria-invalid={state.field === "businessDate"}
          onChange={(e) =>
            setValues({ ...values, businessDate: e.target.value })
          }
        />
      </div>
      {state.message && (
        <p role="alert" className="text-red-800">
          {state.message}
        </p>
      )}
      <SessionRecoveryLink message={state.message} />
      <button className="primary w-full" disabled={pending}>
        {pending ? "Checking…" : "Next: Review crate count"}
      </button>
    </form>
  );
}
