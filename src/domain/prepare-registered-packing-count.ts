import {
  planPackingPhysicalCrateCount, readPendingPackingCount, type StockReview, type StoredPackingCount,
} from "./packing-physical-crate-count.ts";

type DatedStockReview = StockReview & { businessDate: string };

export function prepareRegisteredPackingCount(
  reviewed: DatedStockReview, ownerId: string, rawTotal: string, requestId: string,
): { kind: "ready"; pending: StoredPackingCount; ordinary: number } |
   { kind: "invalid" | "review_packing" } {
  // Avoid both accidental zero from a blank input and coercion from a
  // fractional or exponent value. Database still checks date/revisions.
  if (!/^(?:0|[1-9][0-9]{0,9})$/.test(rawTotal.trim())) return { kind: "invalid" };
  const totalPhysical = Number(rawTotal.trim());
  const plan = planPackingPhysicalCrateCount(reviewed, reviewed, totalPhysical);
  if (plan.status === "review_packing") return { kind: "review_packing" };
  if (plan.status !== "ready") return { kind: "invalid" };
  const { businessId, crateTypeId, businessDate, ordinary, ordinaryRevision, packing, packingRevision } = reviewed;
  const pending = readPendingPackingCount(JSON.stringify({
    version: 2, requestId, ownerId, businessId, crateTypeId, businessDate,
    totalPhysical, ordinary, ordinaryRevision, packing, packingRevision,
  }), { depotId: businessId, ownerId });
  return pending.kind === "packing"
    ? { kind: "ready", pending: pending.pending, ordinary: plan.nextOrdinary }
    : { kind: "invalid" };
}
