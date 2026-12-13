"use client";

import { useEffect, useRef, useState } from "react";
import { depotCrateCountStorageKey } from "@/domain/depot-crate-count-recovery";
import {
  acknowledgePackingCount, readPackingCountRecovery, readPendingPackingCount,
  resolveReviewedPackingCount, type StoredPackingCount,
} from "@/domain/packing-physical-crate-count";
import { checkRegisteredPackingCount } from "./actions";

type Props = { businessId: string; crateTypeId: string; ownerId: string };
type Found = { pending: StoredPackingCount; receipt: unknown };

export function PausedPackingCountRecovery({ businessId, crateTypeId, ownerId }: Props) {
  const [pending, setPending] = useState<StoredPackingCount | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
        refresh();
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", handleStorage);
    };
  }, [businessId, crateTypeId, ownerId]);

  async function check() {
    if (!pending || action.current) return;
    action.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await resolveReviewedPackingCount(
        localStorage, navigator.locks, scope, pending, "check",
        () => checkRegisteredPackingCount(businessId, crateTypeId, pending),
      );
      if (result.kind === "recorded") setFound({ pending, receipt: result.receipt });
      else setError("This count is still pending on this device. Check again before counting these crates.");
    } catch {
      setError("Couldn’t check this count. Try again before counting these crates.");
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
      } else setError("The saved result is confirmed, but the pending count on this device couldn’t be cleared.");
    } catch {
      setError("The saved result is confirmed, but the pending count on this device couldn’t be cleared.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  const result = found && readPackingCountRecovery(found.receipt, found.pending);
  return <div className="space-y-3 text-sm">
    <p>New counts are paused. You can still check a count started on this device.</p>
    {result?.kind === "recorded" ? <>
      <p role="status" className="font-semibold">
        Count recorded: {result.totalPhysical} physical crates on <time dateTime={result.businessDate}>{result.businessDate}</time>.
        {" "}{result.reservedPacking} set aside for packing.
      </p>
      <button type="button" className="depot-flow-control min-h-11" disabled={busy} onClick={acknowledge}>Done</button>
    </> : pending ? (
      <button type="button" className="depot-flow-control min-h-11" disabled={busy} onClick={check}>
        {busy ? "Checking…" : "Check previous count"}
      </button>
    ) : null}
    {error ? <p role="status">{error}</p> : null}
  </div>;
}
