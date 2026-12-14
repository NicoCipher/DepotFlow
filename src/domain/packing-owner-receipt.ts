import { readTestPackingReceipt } from "./packing-sale-draft.ts";

export function readRegisteredPackingReceipt(value: unknown, expectedSaleId: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.saleId !== expectedSaleId) return null;
  if (row.status === "ordinary") {
    if ("packing" in row || "packingDeposit" in row) return null;
    return { items: [], deposit: null };
  }
  if (row.status !== "packing" || !("packingDeposit" in row)) return null;
  const details = readTestPackingReceipt(row.packing, row.packingDeposit);
  return details?.items.length ? details : null;
}
