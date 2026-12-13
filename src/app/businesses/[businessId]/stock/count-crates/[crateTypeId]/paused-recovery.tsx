"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { depotCrateCountStorageKey } from "@/domain/depot-crate-count-recovery";
import {
  acknowledgePackingCount, readPackingCountRecovery, readPendingPackingCount,
  resolveReviewedPackingCount, submitReviewedPackingCount, type StockReview, type StoredPackingCount,
} from "@/domain/packing-physical-crate-count";
import { prepareRegisteredPackingCount } from "@/domain/prepare-registered-packing-count";
import { checkRegisteredPackingCount, closeRegisteredPackingCount, saveRegisteredPackingCount } from "./actions";

type Props = { businessId: string; crateTypeId: string; ownerId: string; paused?: boolean;
  writeReview?: StockReview & { businessDate: string };
};
type Found = { kind: "recorded" | "closed"; pending: StoredPackingCount; receipt: unknown };

export function PackingCountRecovery({ businessId, crateTypeId, ownerId, paused = false, writeReview }: Props) {
  const [pending, setPending] = useState<StoredPackingCount | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [entry, setEntry] = useState("");
  const [proposal, setProposal] = useState<Extract<ReturnType<typeof prepareRegisteredPackingCount>, {kind:"ready"}> | null>(null);
  const [slot, setSlot] = useState<"loading" | "empty" | "held">("loading");
  const action = useRef(false);
  const router = useRouter();
  const scope = { depotId: businessId, ownerId };

  useEffect(() => {
    const activeScope = { depotId: businessId, ownerId };
    const key = depotCrateCountStorageKey(activeScope);
    if (!key) return;
    const refresh = () => {
      try {
        const row = readPendingPackingCount(localStorage.getItem(key), activeScope);
        setPending(row.kind === "packing" && row.pending.crateTypeId === crateTypeId ? row.pending : null);
        setSlot(row.kind === "empty" && typeof navigator.locks?.request === "function" ? "empty" : "held");
      } catch {
        setPending(null);
        setSlot("held");
      }
    };
    const timer = window.setTimeout(refresh, 0);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setFound(null);
        setConfirmClose(false);
        setProposal(null);
        refresh();
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", handleStorage);
    };
  }, [businessId, crateTypeId, ownerId]);

  async function check(mode: "check" | "close") {
    if (!pending || action.current || (mode === "close" && !confirmClose)) return;
    action.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await resolveReviewedPackingCount(
        localStorage, navigator.locks, scope, pending, mode,
        () => mode === "close"
          ? closeRegisteredPackingCount(businessId, crateTypeId, pending, "close_without_saving")
          : checkRegisteredPackingCount(businessId, crateTypeId, pending),
      );
      if (result.kind === "recorded" || result.kind === "closed") {
        setFound({ kind: result.kind, pending, receipt: result.receipt });
      } else {
        setError(mode === "close" ? "Couldn’t confirm that the count closed. Check it before counting these crates again."
          : "This count is still pending on this device. Check it before counting these crates again.");
      }
      setConfirmClose(false);
    } catch {
      setConfirmClose(false);
      setError("Couldn’t confirm this count. Try again before counting these crates.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  function reviewInput() {
    if (!writeReview || slot !== "empty" || action.current) return;
    setError("");
    const next = prepareRegisteredPackingCount(writeReview, ownerId, entry, crypto.randomUUID());
    if (next.kind === "ready") setProposal(next);
    else setError(next.kind === "review_packing"
      ? "The total can’t be lower than the crates already set aside for packing."
      : "Enter the number of physical crates as a whole number.");
  }

  async function saveReviewed() {
    if (!proposal || !writeReview || slot !== "empty" || action.current) return;
    const count = proposal.pending;
    action.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await submitReviewedPackingCount(localStorage, navigator.locks, scope, count, {
        write: () => saveRegisteredPackingCount(businessId, crateTypeId, count),
        lookup: () => checkRegisteredPackingCount(businessId, crateTypeId, count),
      });
      const key = depotCrateCountStorageKey(scope);
      const current = key && readPendingPackingCount(localStorage.getItem(key), scope);
      setSlot(current && current.kind === "empty" ? "empty" : "held");
      if (current && current.kind === "packing" && current.pending.crateTypeId === crateTypeId) {
        setPending(current.pending);
        if (result.kind === "recorded" && current.pending.requestId === count.requestId) {
          setFound({ kind: "recorded", pending: count, receipt: result.receipt });
        }
      }
      if (result.kind !== "recorded") setError("The count could not be confirmed. Check any pending count before trying again.");
      setProposal(null);
    } catch {
      setSlot("held");
      setProposal(null);
      setError("Couldn’t confirm the count. Reopen this page and check before trying again.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  async function acknowledge() {
    if (!found || action.current) return;
    action.current = true;
    setBusy(true);
    setError("");
    try {
      const cleared = await acknowledgePackingCount(localStorage, navigator.locks, scope, found.pending, found.receipt);
      if (cleared) {
        setPending(null);
        setFound(null);
        setEntry("");
        // Do not reopen input on stale stock in the same client tree.
        setSlot("held");
        router.refresh();
      } else setError("The result is confirmed, but this device couldn’t clear the pending count.");
    } catch {
      setError("The result is confirmed, but this device couldn’t clear the pending count.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  const result = found?.kind === "recorded" && readPackingCountRecovery(found.receipt, found.pending);
  if (!paused && !pending && !found && !writeReview) return null;
  return <div className="space-y-3 text-sm">
    {paused ? <p>New counts are paused. You can still check a count started on this device.</p> : null}
    {result && result.kind === "recorded" ? <>
      <p role="status" className="font-semibold">
        Count recorded: {result.totalPhysical} physical crates on <time dateTime={result.businessDate}>{result.businessDate}</time>.
        {" "}{result.reservedPacking} set aside for packing.
      </p>
      <button type="button" className="depot-flow-control min-h-11" disabled={busy} onClick={acknowledge}>Done</button>
    </> : found?.kind === "closed" ? <>
      <p role="status" className="font-semibold">Count closed. Stock was not changed.</p>
      <button type="button" className="depot-flow-control min-h-11" disabled={busy} onClick={acknowledge}>Done</button>
    </> : pending ? confirmClose ? (
      <div className="space-y-2" role="group" aria-label="Confirm closing count">
        <p>If this count already saved, its receipt will appear instead. Otherwise it will close without changing stock.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="depot-flow-control min-h-11" disabled={busy}
            onClick={() => setConfirmClose(false)}>Keep count</button>
          <button type="button" className="depot-flow-control min-h-11" disabled={busy}
            onClick={() => check("close")}>{busy ? "Checking…" : "Close without saving"}</button>
        </div>
      </div>
    ) : (
      <div className="flex flex-wrap gap-2">
        <button type="button" className="depot-flow-control min-h-11" disabled={busy}
          onClick={() => check("check")}>{busy ? "Checking…" : "Check previous count"}</button>
        <button type="button" className="depot-flow-control min-h-11" disabled={busy}
          onClick={() => setConfirmClose(true)}>Cancel this count</button>
      </div>
    ) : writeReview && slot === "empty" ? proposal ? (
      <div className="space-y-2" role="group" aria-label="Review physical count">
        <p>{proposal.pending.totalPhysical} physical crates: {proposal.ordinary} ordinary and {proposal.pending.packing} set aside for packing.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="depot-flow-control min-h-11" disabled={busy}
            onClick={() => setProposal(null)}>Edit count</button>
          <button type="button" className="depot-flow-control min-h-11" disabled={busy}
            onClick={saveReviewed}>{busy ? "Saving…" : "Save count"}</button>
        </div>
      </div>
    ) : (
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); reviewInput(); }}>
        <label className="font-semibold" htmlFor="registered-physical-count">Crates counted</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="registered-physical-count" inputMode="numeric" pattern="[0-9]*" maxLength={10}
            className="depot-flow-control min-h-11 w-28" value={entry} onChange={event => setEntry(event.target.value)}/>
          <button type="submit" className="depot-flow-control min-h-11" disabled={busy}>Review count</button>
        </div>
      </form>
    ) : writeReview && slot === "held" ? <p>Check any pending count or reopen this page before saving a new count.</p> : null}
    {error ? <p role="status">{error}</p> : null}
  </div>;
}
