import { isUuid } from "./ids.ts";

type Count = { quantity: number };
type NamedCount = Count & { name: string };
export type LinkedSettlement = { saleId: string; receipt: string; saleVoided: boolean; bottles: NamedCount[] };
export type CustomerPickup = {
  requestId: string;
  businessDate: string;
  settlementKind?: string;
  complete: Count[];
  bare: Count[];
  loose: Count[];
  linkedSettlement?: LinkedSettlement;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function hasCount(value: unknown): value is Count {
  return isObject(value) && typeof value.quantity === "number" &&
    Number.isSafeInteger(value.quantity) && value.quantity > 0;
}
function counts(value: unknown): value is Count[] {
  return Array.isArray(value) && value.every(hasCount);
}
function readSettlement(value: unknown): LinkedSettlement | undefined {
  if (!isObject(value) || typeof value.saleId !== "string" || !isUuid(value.saleId)
    || typeof value.receipt !== "string" || !value.receipt.trim()
    || typeof value.saleVoided !== "boolean" || !Array.isArray(value.bottles) || !value.bottles.length
    || !value.bottles.every((b): b is NamedCount =>
      isObject(b) && typeof b.name === "string" && Boolean(b.name.trim()) && hasCount(b))) return;
  return { saleId: value.saleId, receipt: value.receipt, saleVoided: value.saleVoided, bottles: value.bottles };
}

export function readCustomerPickupHistory(value: unknown): CustomerPickup[] | null {
  if (!Array.isArray(value)) return null;
  const result: CustomerPickup[] = [];
  for (const row of value) {
    if (!isObject(row) || typeof row.requestId !== "string" || !isUuid(row.requestId)
      || typeof row.businessDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.businessDate)
      || !counts(row.complete) || !counts(row.bare) || !counts(row.loose)) return null;
    const linkedSettlement = readSettlement(row.linkedSettlement);
    if (row.linkedSettlement !== undefined && !linkedSettlement) return null;
    result.push({
      requestId: row.requestId, businessDate: row.businessDate,
      settlementKind: typeof row.settlementKind === "string" ? row.settlementKind : undefined,
      complete: row.complete, bare: row.bare, loose: row.loose, linkedSettlement,
    });
  }
  return result;
}
export const returnQuantity = (rows: Count[]) => rows.reduce((total, row) => total + row.quantity, 0);
