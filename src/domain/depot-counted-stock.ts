import type { BulkDrinkCount } from "./depot-bulk-counts.ts";
import type { SharedDrinkSelection } from "./depot-drink-draft.ts";

export function countedDepotStock(selection: SharedDrinkSelection, counts: BulkDrinkCount[]) {
  const byId = new Map(counts.map(row => [row.catalogueId, row]));
  return selection.ids.map(id => {
    const row = byId.get(id);
    const loose = row?.looseBottles ?? null;
    const full = row?.fullCrates ?? null;
    const units = row?.pockets ?? null;
    const kind = row?.countPackKind ?? "crate";
    return { id, loose, full, units, kind,
      review: row?.needsMappingReview === true,
      total: loose === null || full === null || units === null || row?.needsMappingReview
        ? null : full * units + loose,
    };
  });
}
