import { isUuid } from "./ids.ts";

export type BulkDrinkCount = {
  catalogueId: string; pockets: number; ready: boolean; needsMappingReview: boolean;
  fullCrates: number | null; looseBottles: number | null;
};
export function parseBulkDrinkCounts(raw: unknown): BulkDrinkCount[] | null {
  if (!Array.isArray(raw) || raw.length > 40) return null;
  const quantity = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647;
  const ids = new Set<string>();
  const rows: BulkDrinkCount[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object" || typeof r.catalogueId !== "string" || !isUuid(r.catalogueId) ||
      ids.has(r.catalogueId) || !quantity(r.pockets) || r.pockets < 1 || r.pockets > 120 ||
      typeof r.ready !== "boolean" || typeof r.needsMappingReview !== "boolean" ||
      ((r.fullCrates !== null || r.looseBottles !== null) && (!quantity(r.fullCrates) || !quantity(r.looseBottles) ||
        r.fullCrates*r.pockets+r.looseBottles>2147483647))) return null;
    ids.add(r.catalogueId);
    rows.push(r as BulkDrinkCount);
  }
  return rows;
}
