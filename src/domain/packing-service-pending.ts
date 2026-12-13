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
