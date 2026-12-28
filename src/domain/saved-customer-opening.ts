import { isUuid } from "./ids.ts";

export type SavedOpeningEmpty = { type: string; name: string; quantity: number };

/** Read the immutable opening rows. Their saved labels are evidence of what
 * the owner recorded; do not substitute the current catalogue or balances. */
export function readSavedOpeningEmpties(value: unknown, kind: "crate" | "bottle"): SavedOpeningEmpty[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const seen = new Set<string>();
  const result: SavedOpeningEmpty[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const { type, name, quantity } = row;
    if (typeof type !== "string" || !type.trim() ||
        (kind === "crate" && !isUuid(type)) ||
        typeof name !== "string" || !name.trim() ||
        typeof quantity !== "number" || !Number.isInteger(quantity) ||
        quantity < 1 || quantity > 2_147_483_647) return null;
    const key = kind === "crate" ? type.toLowerCase() : type;
    if (seen.has(key)) return null;
    seen.add(key);
    result.push({ type, name, quantity });
  }
  return result;
}
