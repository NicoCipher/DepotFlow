import type { BulkDrinkCount } from "./depot-bulk-counts.ts";
import type { SharedDrinkSelection } from "./depot-drink-draft.ts";
import type { OpeningPriceDrafts } from "./depot-opening-prices.ts";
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
