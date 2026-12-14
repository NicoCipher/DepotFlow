import { isUuid } from "./ids.ts";

export type PackingServiceScope = {
  actorId: string;
  businessId: string;
  customerId: string;
  saleId: string;
};

export type PendingPackingService =
  | { kind: "return"; requestId: string; crateTypeId: string; outstanding: number }
  | { kind: "refund"; requestId: string; returnId: string; amount: number; method: "cash" | "transfer" };

function uuid(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function positiveInt4(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647;
}

export function packingServicePendingKey(scope: PackingServiceScope): string | null {
  const ids = [scope.actorId, scope.businessId, scope.customerId, scope.saleId];
  return ids.every(uuid) ? `depotflow:packing-service:v1:${ids.map(value => value.toLowerCase()).join(":")}` : null;
}

export function parsePendingPackingService(value: unknown): PendingPackingService | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!uuid(row.requestId)) return null;
  if (row.kind === "return" && uuid(row.crateTypeId) && positiveInt4(row.outstanding))
    return { kind: "return", requestId: row.requestId, crateTypeId: row.crateTypeId, outstanding: row.outstanding };
  if (row.kind === "refund" && uuid(row.returnId) && positiveInt4(row.amount) &&
    (row.method === "cash" || row.method === "transfer"))
    return { kind: "refund", requestId: row.requestId, returnId: row.returnId, amount: row.amount, method: row.method };
  return null;
}

export function readPackingServiceStatus(
  scope: PackingServiceScope, request: PendingPackingService, payload: unknown,
): "recorded" | "closed" | "unknown" {
  if (!payload || typeof payload !== "object") return "unknown";
  const status = payload as { status?: unknown; receipt?: unknown; requestId?: unknown };
  if (status.status === "closed") return status.requestId === request.requestId ? "closed" : "unknown";
  if (status.status !== "recorded" || !status.receipt || typeof status.receipt !== "object") return "unknown";
  const entry = status.receipt as Record<string, unknown>;
  if (request.kind === "return") {
    return entry.requestId === request.requestId && entry.saleId === scope.saleId &&
      entry.crateTypeId === request.crateTypeId && entry.returned === 1 && entry.stillOwed === request.outstanding - 1
      ? "recorded" : "unknown";
  }
  return entry.state === "owner_recorded" && entry.returnId === request.returnId &&
    entry.payoutId === request.requestId && entry.amount === request.amount && entry.method === request.method
    ? "recorded" : "unknown";
}

export const PACKING_SERVICE_CHANGE_EVENT = "depotflow:packing-service-change";
export const PACKING_SERVICE_CLOSED_EVENT = "depotflow:packing-service-closed";
type PendingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Caller must hold the per-sale browser lock while reserving. */
export function reservePackingService(
  storage: PendingStorage, key: string, value: unknown,
): "reserved" | "already-pending" | "unavailable" {
  const request = parsePendingPackingService(value);
  if (!request) return "unavailable";
  try {
    if (storage.getItem(key) !== null) return "already-pending";
    const raw = JSON.stringify(request);
    storage.setItem(key, raw);
    return storage.getItem(key) === raw ? "reserved" : "unavailable";
  } catch { return "unavailable"; }
}

export function clearConfirmedPackingService(storage: PendingStorage, key: string, raw: string) {
  try {
    if (storage.getItem(key) !== raw) return false;
    storage.removeItem(key);
    return storage.getItem(key) === null;
  } catch { return false; }
}

export function readPackingServiceCapability(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const cap = value as Record<string, unknown>;
  if (typeof cap.returns !== "boolean" || typeof cap.refunds !== "boolean") return null;
  return { returns: cap.returns, refunds: cap.refunds };
}
