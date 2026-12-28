import { isUuid } from "./ids.ts";
import { isOpeningPackKind, type OpeningPackKind } from "./depot-bulk-counts.ts";

export type OpeningPriceRow = {
  id: string; name: string; units: number | null; kind: OpeningPackKind | null;
  needsReview: boolean; basisChanged: boolean; revision: string | null;
  cost: number | null; selling: number | null; loose: number | null;
};
export type OpeningPriceDrafts = { selectionRevision: string; rows: OpeningPriceRow[] };
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const amount = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 2147483647;
const costAmount = (v: unknown) => v === 0 || amount(v);
const sellingAmount = (v: unknown) => amount(v) && Number(v) % 50 === 0;
const uuid = (v: unknown): v is string => typeof v === "string" && isUuid(v);
export function parseOpeningPriceDrafts(v: unknown): OpeningPriceDrafts | null {
  if (!obj(v) || !uuid(v.selectionRevision) || !Array.isArray(v.rows) || v.rows.length < 1 || v.rows.length > 250) return null;
  const rows: OpeningPriceRow[] = [];
  for (const row of v.rows) {
    if (!obj(row) || !uuid(row.id) || typeof row.name !== "string" || !row.name ||
        typeof row.basisChanged !== "boolean" || typeof row.needsReview !== "boolean" ||
        (row.units === null ? row.kind !== null : (!isOpeningPackKind(row.kind) || !amount(row.units) || Number(row.units) > 120)) ||
        (row.revision === null ? [row.cost,row.selling,row.loose].some(x=>x !== null)
          : (!uuid(row.revision) || !sellingAmount(row.selling) || (row.cost !== null && !costAmount(row.cost)) || (row.loose !== null && !sellingAmount(row.loose)))) ||
        rows.some(x=>x.id===row.id)) return null;
    rows.push(row as OpeningPriceRow);
  }
  return {selectionRevision:v.selectionRevision,rows};
}
export function parseOpeningPrice(input: unknown, cost = false) {
  if (typeof input !== "string" || !/^[0-9]{1,10}$/.test(input.trim())) return null;
  const n=Number(input.trim());
  return (cost ? costAmount(n) : sellingAmount(n)) ? n : null;
}
export function openingPricePackLabel(kind: OpeningPackKind) {
  return kind === "carton_cans" ? {pack:"carton",unit:"can"} : {pack:kind==="pack_bottles"?"pack":"crate",unit:"bottle"};
}
