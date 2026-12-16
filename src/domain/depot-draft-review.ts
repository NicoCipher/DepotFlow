import type { BulkDrinkCount } from "./depot-bulk-counts.ts";
import type { SharedDrinkSelection } from "./depot-drink-draft.ts";
import { openingPricePackLabel, type OpeningPriceDrafts } from "./depot-opening-prices.ts";
import { openingBreweryCodes } from "./opening-brewery-empties.ts";
import type { OpeningReturns } from "./opening-returns.ts";

export function depotDraftReview(selection: SharedDrinkSelection | null, counts: BulkDrinkCount[] | null,
  prices: OpeningPriceDrafts | null, returns: OpeningReturns | null) {
  if (!selection?.revision || !selection.ids.length || !counts ||
      prices?.selectionRevision !== selection.revision || prices.rows.length !== selection.ids.length ||
      !returns?.revision || returns.legacyNeedsRecount ||
      !openingBreweryCodes.every(code => Object.hasOwn(returns.counts, code))) return null;
  const byCount = new Map(counts.map(row => [row.catalogueId, row]));
  const byPrice = new Map(prices.rows.map(row => [row.id, row]));
  const rows = [];
  for (const id of selection.ids) {
    const count = byCount.get(id);
    const price = byPrice.get(id);
    if (!count?.ready || count.needsMappingReview || count.fullCrates === null || count.looseBottles === null ||
        !price?.kind || price.needsReview || price.basisChanged || price.selling === null || price.units !== count.pockets ||
        price.kind !== (count.countPackKind ?? "crate")) return null;
    rows.push({ ...price, kind: price.kind, selling: price.selling, full: count.fullCrates, looseCount: count.looseBottles });
  }
  const returnGroups = openingBreweryCodes.map(code => ({
    code,
    lines: returns.options.filter(option => option.brewery === code).flatMap(option => {
      const quantity = returns.counts[code]?.[option.key];
      return quantity === undefined ? [] : [{ ...option, quantity }];
    }),
  }));
  return { rows: rows.sort((a,b) => a.name.localeCompare(b.name)), returnGroups };
}

export function depotDraftProgress(selection: SharedDrinkSelection | null, counts: BulkDrinkCount[] | null,
  prices: OpeningPriceDrafts | null, returns: OpeningReturns | null) {
  const selected = selection?.revision ? selection.ids : [];
  if (!selected.length) return null;
  const ids = new Set(selected);
  const selectedCounts = counts?.filter(row => ids.has(row.catalogueId));
  const hasCounts = selectedCounts?.length === selected.length;
  const counted = hasCounts ? selectedCounts.filter(row => row.looseBottles !== null).length : null;
  const checked = returns ? openingBreweryCodes.filter(code => Object.hasOwn(returns.counts,code)).length : null;
  const trustworthyPrices = prices?.selectionRevision === selection?.revision &&
    prices?.rows.length === selected.length && prices.rows.every(row => ids.has(row.id));
  const priced = trustworthyPrices ?
    prices.rows.filter(row => row.kind && !row.needsReview && !row.basisChanged && row.selling !== null).length : null;
  const mapped = hasCounts && selectedCounts.every(row => row.ready && !row.needsMappingReview &&
    row.pockets !== null && row.fullCrates !== null);
  const next: "count" | "returns" | "mapping" | "prices" | "verify" = counted === null ? "verify" :
    counted < selected.length ? "count" :
    !returns ? "verify" :
    returns.legacyNeedsRecount || checked !== openingBreweryCodes.length ? "returns" :
    !mapped || (trustworthyPrices && prices.rows.some(row => !row.kind || row.needsReview)) ? "mapping" :
    priced === null ? "verify" :
    priced !== selected.length ? "prices" : "verify";
  return { selected:selected.length, counted, checked, priced, next };
}

/** Explain the current crate-only handoff from already verified saved rows.
 * This is display only: the posting RPC still decides whether posting is allowed.
 */
export function savedNonCrateStock(draft: ReturnType<typeof depotDraftReview>) {
  return (draft?.rows ?? []).flatMap(row => {
    if (row.kind === "crate" || (row.full === 0 && row.looseCount === 0)) return [];
    const { pack, unit } = openingPricePackLabel(row.kind);
    const quantity = [
      row.full ? `${row.full} ${pack}${row.full === 1 ? "" : "s"}` : "",
      row.looseCount ? `${row.looseCount} loose ${unit}${row.looseCount === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" + ");
    return [{ id: row.id, name: row.name, quantity }];
  });
}
