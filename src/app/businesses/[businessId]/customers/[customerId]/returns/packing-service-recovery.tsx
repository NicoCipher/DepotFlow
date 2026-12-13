"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { clearConfirmedPackingService, PACKING_SERVICE_CHANGE_EVENT, packingServicePendingKey, parsePendingPackingService, type PackingServiceScope } from "@/domain/packing-service-pending";
import { checkRegisteredPackingService } from "./packing-service-status-action";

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

export function PackingServiceRecovery({ scope }: { scope: PackingServiceScope }) {
  const key = packingServicePendingKey(scope);
  const router = useRouter();
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<"checking" | "unknown" | "recorded" | null>(null);
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key ? window.localStorage.getItem(key) : null; }
    catch { return undefined; }
  }, serverSnapshot);
  const request = decode(raw);
  async function check() {
    if (inFlight.current || !key || !request || !raw) return;
    inFlight.current = true;
    setNotice("checking");
    try {
      const result = await checkRegisteredPackingService(scope, request);
      if (result !== "recorded") {
        setNotice("unknown");
        return;
      }
      try {
        if (clearConfirmedPackingService(window.localStorage, key, raw))
          window.dispatchEvent(new Event(PACKING_SERVICE_CHANGE_EVENT));
      } catch { /* Keep pending rather than attempting to write another record. */ }
      setNotice("recorded");
      router.refresh();
    } catch { setNotice("unknown"); }
    finally { inFlight.current = false; }
  }

  if (!request) return notice === "recorded" ? <p className="text-sm" role="status">Saved record confirmed.</p> : null;
  const kind = request.kind === "return" ? "return" : "refund";
  return <div className="mt-2 text-sm">
    <p role="status">{notice === "recorded" ? "Saved record confirmed." : notice === "unknown"
      ? `The ${kind} is still unconfirmed. Do not record it again yet.`
      : `Check whether your previous carry-crate ${kind} was saved.`}</p>
    <button type="button" className="depot-flow-control" onClick={() => { void check(); }} disabled={notice === "checking"}>
      {notice === "checking" ? "Checking…" : "Check saved record"}
    </button>
  </div>;
}
