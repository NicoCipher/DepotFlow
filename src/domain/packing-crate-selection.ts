import { isUuid } from "./ids.ts";
import { toBottles } from "./quantity.ts";

export type PackingOption = { id: string; label: string; available: number };
export type PackingSelection = { crateTypeId: string; quantity: number };
type PackingLine = { productId: string; quantity: {
  crates: number; bottles: number; fraction: number; eighths?: number
} };

export function uncratedDrinkCount(lines: readonly PackingLine[],
  products: readonly {id: string; bottles_per_crate: number}[]): number {
  const sizes = new Map(products.map(p => [p.id, p.bottles_per_crate]));
  try {
    let total = 0;
    for (const { productId, quantity: q } of lines) {
      const size = sizes.get(productId);
      if (!size || !Number.isSafeInteger(q.crates) || q.crates < 0) return 0;
      total += toBottles(q.crates + (q.eighths ? q.eighths / 8 : q.fraction / 4), size, q.bottles) - q.crates * size;
    }
    return Number.isSafeInteger(total) ? Math.max(0, total) : 0;
  } catch {
    return 0;
  }
}

export function availablePackingOptions(options: readonly PackingOption[]) {
  const counts = new Map<string, number>();
  for (const o of options) counts.set(o.id, (counts.get(o.id) ?? 0) + 1);
  return options.filter(o => o.id && o.label.trim() && counts.get(o.id) === 1 &&
    Number.isSafeInteger(o.available) && o.available > 0);
}

export function validPackingSelection(selected: readonly PackingSelection[],
 options: readonly PackingOption[], named: boolean, loose: number) {
  if (!selected.length) return true;
  if (!named || !Number.isSafeInteger(loose) || loose < 1) return false;
  const stock = new Map(availablePackingOptions(options).map(o => [o.id,o.available]));
  let total = 0;
  for (const row of selected) {
    const available = stock.get(row.crateTypeId);
    if (!available || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > available) return false;
    stock.delete(row.crateTypeId);
    total += row.quantity;
    if (total > loose) return false;
  }
  return true;
}

/** Interpret only the verified options returned by the narrow checkout API. */
export function parsePackingOptions(value:unknown): PackingOption[] | undefined {
  if (!Array.isArray(value) || value.length > 100) return undefined;
  const options: PackingOption[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string"
      || !isUuid(entry.id) || typeof entry.label !== "string" || !entry.label.trim()
      || entry.label.length>150 || !Number.isSafeInteger(entry.available) || entry.available<1)
      return undefined;
    options.push({id:entry.id.toLowerCase(),label:entry.label,available:entry.available});
  }
  return availablePackingOptions(options).length===options.length ? options : undefined;
}
