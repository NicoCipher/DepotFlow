import { isUuid } from "./ids.ts";
import type { PackingSelection } from "./packing-crate-selection.ts";

export type PackingSaleDraft =
  | { customerId: string; selected: PackingSelection[] }
  | "needs_review";

export const packingSaveNeedsReview =
  "This draft includes a carry crate. Review it before saving the sale.";

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function readPackingSaleDraft(value: unknown, customerId: string): PackingSaleDraft | undefined {
  if (value === undefined) return undefined;
  // Never restore invalid packing data as a ready-to-save, drinks-only sale.
  if (!record(value) || typeof value.customerId !== "string" || !isUuid(value.customerId)
    || value.customerId !== customerId || !Array.isArray(value.selected)
    || value.selected.length < 1 || value.selected.length > 20) return "needs_review";

  const selected: PackingSelection[] = [];
  const ids = new Set<string>();
  for (const row of value.selected as unknown[]) {
    if (!record(row) || typeof row.crateTypeId !== "string" || !isUuid(row.crateTypeId)
      || typeof row.quantity !== "number" || !Number.isSafeInteger(row.quantity)
      || row.quantity < 1 || row.quantity > 2147483647) return "needs_review";
    const id = row.crateTypeId.toLowerCase();
    if (ids.has(id)) return "needs_review";
    ids.add(id);
    selected.push({crateTypeId:id,quantity:row.quantity});
  }
  return {customerId,selected};
}
