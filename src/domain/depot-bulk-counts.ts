import { isUuid } from "./ids.ts";

export type OpeningPackKind = "crate" | "carton_cans" | "pack_bottles";
export const isOpeningPackKind = (v: unknown): v is OpeningPackKind =>
  v === "crate" || v === "carton_cans" || v === "pack_bottles";

export type BulkDrinkCount = {
  editRevision?: string | null;
  countPackKind?: OpeningPackKind | null;
  catalogueId: string; pockets: number | null; ready: boolean; needsMappingReview: boolean;
  fullCrates: number | null; looseBottles: number | null;
};
export function parseBulkDrinkCounts(raw: unknown): BulkDrinkCount[] | null {
  if (!Array.isArray(raw) || raw.length > 250) return null;
  const quantity = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647;
  const ids = new Set<string>();
  const rows: BulkDrinkCount[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object" || typeof r.catalogueId !== "string" || !isUuid(r.catalogueId) ||
      ids.has(r.catalogueId) || (r.pockets !== null && (!quantity(r.pockets) || r.pockets < 1 || r.pockets > 120)) ||
      (r.editRevision != null && (typeof r.editRevision !== "string" || !isUuid(r.editRevision) || r.looseBottles === null)) ||
      (r.countPackKind != null && (!isOpeningPackKind(r.countPackKind) || r.pockets === null)) ||
      typeof r.ready !== "boolean" || typeof r.needsMappingReview !== "boolean" ||
      (r.looseBottles !== null && !quantity(r.looseBottles)) ||
      (r.pockets === null ? r.fullCrates !== null :
        ((r.fullCrates !== null || r.looseBottles !== null) && (!quantity(r.fullCrates) ||
          !quantity(r.looseBottles) || r.fullCrates*r.pockets+r.looseBottles>2147483647)))) return null;
    ids.add(r.catalogueId);
    rows.push(r as BulkDrinkCount);
  }
  return rows;
}
