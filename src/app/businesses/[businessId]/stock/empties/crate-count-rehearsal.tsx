"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { depotCrateCountStorageKey, readPendingDepotCrateCount,
  type DepotCrateCountState, type PendingDepotCrateCount } from "@/domain/depot-crate-count-recovery";
import { acknowledgeDepotCrateCount, closeReviewedDepotCrateCount } from "@/domain/depot-crate-count-session";
import { checkDepotCrateCountReceipt, submitReviewedDepotCrateCount } from "@/domain/depot-crate-count-submit";
import { rehearseCheckCrateCount, rehearseCloseCrateCount, rehearseSaveCrateCount } from "./rehearsal-actions";

type Props = { depotId: string; ownerId: string; crateTypeId: string; crateName: string; quantity: number };
type Confirmation = { kind: "recorded" | "closed"; receipt: unknown; count: PendingDepotCrateCount };

export function CrateCountRehearsal({ depotId, ownerId, crateTypeId, crateName, quantity }: Props) {
  const router = useRouter();
  const [state, setState] = useState<DepotCrateCountState | null>(null);
  const [proposed, setProposed] = useState("");
  const [review, setReview] = useState<PendingDepotCrateCount | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const key = depotCrateCountStorageKey({ depotId, ownerId });
  useEffect(() => {
    if (!key) return;
    const update = () => {
      try { setState(readPendingDepotCrateCount(localStorage.getItem(key), { depotId, ownerId })); }
      catch { setState({ kind: "invalid" }); }
    };
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) update(); };
    const frame = requestAnimationFrame(update);
    window.addEventListener("storage", onStorage);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("storage", onStorage); };
  }, [key, depotId, ownerId]);

  async function lookup(args: { p_business_id: string; p_request_id: string }) {
    const response = await rehearseCheckCrateCount(args.p_business_id, ownerId, args.p_request_id);
    return response.ok ? response.data : null;
  }
  function refreshLocal() {
    try { if (key) setState(readPendingDepotCrateCount(localStorage.getItem(key), { depotId, ownerId })); }
    catch { setState({ kind: "invalid" }); }
  }
  async function save(count: PendingDepotCrateCount) {
    setBusy(true);
    setMessage("");
    try {
      const result = await submitReviewedDepotCrateCount(localStorage, navigator.locks, { depotId, ownerId }, count, {
        write: async () => {
          const response = await rehearseSaveCrateCount(count);
          if (!response.ok) throw new Error("Save not confirmed");
          return response.data;
        },
        lookup,
      });
      if (result.kind === "recorded") setConfirmation({ ...result, count });
      else if (result.kind === "blocked") setMessage("Couldn’t prepare a safe save.");
      else setMessage("Check the pending count before recording another.");
    } catch { setMessage("Couldn’t confirm the count."); }
    finally { setReview(null); refreshLocal(); setBusy(false); }
  }
  async function resolve(count: PendingDepotCrateCount, close: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const result = close
        ? await closeReviewedDepotCrateCount(localStorage, navigator.locks, { depotId, ownerId }, count,
            async args => {
              const response = await rehearseCloseCrateCount(args.p_business_id, ownerId, args.p_request_id);
              return response.ok ? response.data : null;
            })
        : await checkDepotCrateCountReceipt(lookup, count);
      if (result.kind === "recorded" || result.kind === "closed")
        setConfirmation({ ...result, count });
      else setMessage("Still waiting for confirmation. No new count was sent.");
    } catch { setMessage("Couldn’t confirm the count."); }
    finally { refreshLocal(); setBusy(false); }
  }
  async function acknowledge(value: Confirmation) {
    setBusy(true);
    try {
      const cleared = await acknowledgeDepotCrateCount(
        localStorage, navigator.locks, { depotId, ownerId }, value.count, value.receipt);
      if (cleared) { setConfirmation(null); setProposed(""); setMessage(""); router.refresh(); }
      else setMessage("Couldn’t clear this pending count. Refresh and check again.");
    } finally { refreshLocal(); setBusy(false); }
  }

  const parsed = /^\d{1,10}$/.test(proposed) ? Number(proposed) : NaN;
  const valid = Number.isInteger(parsed) && parsed <= 2147483647;
  const pending = state?.kind === "pending" ? state.count : null;
  return <section className="mx-auto w-full max-w-md space-y-4 pb-8">
    <h1 className="text-2xl font-extrabold">Count empty crates</h1>
    <p>{crateName} · Current count: {quantity}</p>
    {state === null && <p role="status">Checking for a pending count…</p>}
    {state?.kind === "invalid" && <p role="alert">Pending count unavailable. No new count was sent.</p>}
    {state?.kind === "empty" && !review && !confirmation && <>
      <label className="block">Crates counted <input inputMode="numeric" value={proposed} onChange={e => setProposed(e.target.value)}
        className="block w-full rounded-lg border border-[var(--rule)] p-2" /></label>
      <button className="depot-flow-control min-h-11" disabled={!valid || busy} onClick={() => setReview({
        version: 1, depotId, ownerId, crateTypeId, expectedQuantity: quantity, quantity: parsed,
        requestId: crypto.randomUUID(), businessDate: "2026-12-13",
      })}>Review count</button>
    </>}
    {review && !confirmation && !pending && <div className="space-y-2">
      <p>Review: {review.expectedQuantity} → {review.quantity} crates · {review.businessDate}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={() => void save(review)}>Save count</button>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={() => setReview(null)}>Edit count</button>
    </div>}
    {pending && !confirmation && <div className="space-y-2">
      <p>Pending count: {pending.quantity} crates · {pending.businessDate}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={() => void resolve(pending, false)}>Check count</button>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={() => void resolve(pending, true)}>Cancel pending count</button>
    </div>}
    {confirmation && <div className="space-y-2">
      <p role="status">{confirmation.kind === "recorded"
        ? `Count saved: ${confirmation.count.quantity} crates · ${confirmation.count.businessDate}`
        : "Pending count cancelled. Stock was not changed."}</p>
      <button className="depot-flow-control min-h-11" disabled={busy} onClick={() => void acknowledge(confirmation)}>Done</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
