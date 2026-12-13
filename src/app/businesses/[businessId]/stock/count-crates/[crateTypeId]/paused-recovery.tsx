"use client";

import { useEffect, useRef, useState } from "react";
import { depotCrateCountStorageKey } from "@/domain/depot-crate-count-recovery";
import {
  acknowledgePackingCount, readPackingCountRecovery, readPendingPackingCount,
  resolveReviewedPackingCount, type StoredPackingCount,
} from "@/domain/packing-physical-crate-count";
import { checkRegisteredPackingCount, closeRegisteredPackingCount } from "./actions";

type Props = { businessId: string; crateTypeId: string; ownerId: string; paused?: boolean };
type Found = { kind: "recorded" | "closed"; pending: StoredPackingCount; receipt: unknown };

export function PackingCountRecovery({ businessId, crateTypeId, ownerId, paused = false }: Props) {
  const [pending, setPending] = useState<StoredPackingCount | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const action = useRef(false);
  const scope = { depotId: businessId, ownerId };

  useEffect(() => {
    const activeScope = { depotId: businessId, ownerId };
    const key = depotCrateCountStorageKey(activeScope);
    if (!key) return;
    const refresh = () => {
      try {
        const row = readPendingPackingCount(localStorage.getItem(key), activeScope);
        setPending(row.kind === "packing" && row.pending.crateTypeId === crateTypeId ? row.pending : null);
      } catch {
        setPending(null);
      }
    };
    const timer = window.setTimeout(refresh, 0);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setFound(null);
        setConfirmClose(false);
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
      } else setError("The result is confirmed, but this device couldn’t clear the pending count.");
    } catch {
      setError("The result is confirmed, but this device couldn’t clear the pending count.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  const result = found?.kind === "recorded" && readPackingCountRecovery(found.receipt, found.pending);
  if (!paused && !pending && !found) return null;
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
    ) : null}
    {error ? <p role="status">{error}</p> : null}
  </div>;
}
