"use client";

import { clearConfirmedPackingService, PACKING_SERVICE_CHANGE_EVENT, packingServicePendingKey, parsePendingPackingService, reservePackingService, type PackingServiceScope, type PendingPackingService } from "@/domain/packing-service-pending";
import { recordRegisteredPackingService } from "./packing-service-write-action";

export async function recordPackingServiceFromBrowser(scope: PackingServiceScope, pending: PendingPackingService, bankRef: string | null) {
  const key = packingServicePendingKey(scope);
  const request = parsePendingPackingService(pending);
  if (!key || !request || typeof navigator.locks?.request !== "function") return "unavailable";
  return navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) return "already-pending" as const;
    let storage: Storage;
    try { storage = window.localStorage; }
    catch { return "unavailable"; }
    const reservation = reservePackingService(storage, key, request);
    if (reservation !== "reserved") return reservation;
    window.dispatchEvent(new Event(PACKING_SERVICE_CHANGE_EVENT));
    try {
      const result = await recordRegisteredPackingService(scope, request, bankRef);
      if (result === "recorded" && clearConfirmedPackingService(storage, key, JSON.stringify(request)))
        window.dispatchEvent(new Event(PACKING_SERVICE_CHANGE_EVENT));
      return result;
    } catch { return "unknown"; }
  }).catch(() => "unavailable" as const);
}
