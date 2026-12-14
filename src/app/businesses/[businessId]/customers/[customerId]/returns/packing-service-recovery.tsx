"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { clearConfirmedPackingService, PACKING_SERVICE_CLOSED_EVENT, PACKING_SERVICE_CHANGE_EVENT, packingServicePendingKey, parsePendingPackingService, type PackingServiceScope } from "@/domain/packing-service-pending";
import { checkRegisteredPackingService, closeRegisteredPackingAttempt } from "./packing-service-status-action";

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(PACKING_SERVICE_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(PACKING_SERVICE_CHANGE_EVENT, listener);
  };
}
const serverSnapshot = () => null;
function decode(raw: string | null | undefined) {
  if (!raw) return null;
  try { return parsePendingPackingService(JSON.parse(raw)); }
  catch { return null; }
}

type Outcome = "checking" | "closing" | "unknown" | "recorded" | "closed";
const terminal = (kind: "return" | "refund", phase: "recorded" | "closed") => phase === "recorded"
  ? "Saved record confirmed."
  : kind === "refund" ? "The old refund record didn’t save. If you’ve already paid, don’t pay again."
    : "The old crate return didn’t save. You can record the return now.";

export function PackingServiceRecovery({ scope }: { scope: PackingServiceScope }) {
  const key = packingServicePendingKey(scope);
  const router = useRouter();
  const inFlight = useRef(false);
  const [result, setResult] = useState<{ raw: string; kind: "return" | "refund"; phase: Outcome } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key ? window.localStorage.getItem(key) : null; }
    catch { return undefined; }
  }, serverSnapshot);
  const request = decode(raw);
  const phase = result?.raw === raw ? result?.phase : null;
  async function resolve(close: boolean) {
    if (inFlight.current || !key || !request || !raw || (close && confirming !== raw)) return;
    inFlight.current = true;
    setConfirming(null);
    const update = (phase: Outcome) => setResult({ raw, kind: request.kind, phase });
    update(close ? "closing" : "checking");
    try {
      const outcome = await (close ? closeRegisteredPackingAttempt : checkRegisteredPackingService)(scope, request);
      if (outcome !== "recorded" && outcome !== "closed") {
        update("unknown");
        return;
      }
      try {
        if (clearConfirmedPackingService(window.localStorage, key, raw)) {
          window.dispatchEvent(new Event(PACKING_SERVICE_CHANGE_EVENT));
          if (outcome === "closed")
            window.dispatchEvent(new CustomEvent(PACKING_SERVICE_CLOSED_EVENT, { detail: request.requestId }));
        }
      } catch { /* Keep the pending entry if storage could not be updated. */ }
      update(outcome);
      router.refresh();
    } catch { update("unknown"); }
    finally { inFlight.current = false; }
  }

  if (!request) return result && (result.phase === "recorded" || result.phase === "closed")
    ? <p className="text-sm" role="status">{terminal(result.kind, result.phase)}</p> : null;
  const kind = request.kind;
  const busy = phase === "checking" || phase === "closing";
  const armed = phase === "unknown" && confirming === raw;
  return <div className="mt-2 space-y-1 text-sm">
    <p role="status">{phase === "recorded" || phase === "closed" ? terminal(kind, phase)
      : phase === "unknown" ? `The ${kind} is still unconfirmed. Do not record it again yet.`
      : `Check whether your previous carry-crate ${kind} was saved.`}</p>
    {!armed && <button type="button" className="depot-flow-control" onClick={() => { void resolve(false); }} disabled={busy}>
      {phase === "checking" ? "Checking…" : phase === "closing" ? "Closing…" : "Check saved record"}
    </button>}
    {phase === "unknown" && (armed
      ? <div role="group" aria-label="Close this save attempt">
          <p>If it saved, DepotFlow will keep the record. Otherwise this stops the old attempt from posting later.
            {kind === "refund" && " It won’t send or reverse money."}</p>
          <button type="button" className="depot-flow-control" onClick={() => { void resolve(true); }}>Confirm close</button>
          <button type="button" className="depot-flow-control" onClick={() => setConfirming(null)}>Keep checking</button>
        </div>
      : <button type="button" className="depot-flow-control" onClick={() => setConfirming(raw ?? null)}>Close if not saved</button>)}
  </div>;
}
