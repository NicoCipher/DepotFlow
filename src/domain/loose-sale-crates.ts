import { isUuid } from "./ids.ts";

export type LooseSaleCrateStock = { crateTypeId: string; pocketCount: number; available: number };
export type LooseSaleCrateRequest = { crateTypeId: string; quantity: number };

/**
 * Validate additional physical crates handed out for loose drinks. The caller
 * must obtain exact bare-crate stock from the active depot, not a brewery pool
 * or a client-supplied stock count. This is a read-only quote, not a writer.
 */
export function planLooseSaleCrates(looseBottles: number, requested: readonly LooseSaleCrateRequest[],
  stock: readonly LooseSaleCrateStock[]) {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
  if (!count(looseBottles) || requested.length > 50) throw new Error("Check the loose bottles and crates.");
  if (requested.length && looseBottles === 0) throw new Error("Add loose bottles before including a packing crate.");
  const byType = new Map(stock.map(row => [row.crateTypeId, row]));
  const seen = new Set<string>();
  let crates = 0;
  let pockets = 0;
  const items = requested.map(({ crateTypeId, quantity }) => {
    const row = byType.get(crateTypeId);
    if (!isUuid(crateTypeId) || !row || !count(row.available) ||
        !count(row.pocketCount) || row.pocketCount === 0 || seen.has(crateTypeId))
      throw new Error("Choose each available packing crate type once.");
    if (!count(quantity) || quantity === 0 || quantity > row.available)
      throw new Error("Check how many of those crates are available.");
    seen.add(crateTypeId);
    crates += quantity;
    pockets += quantity * row.pocketCount;
    if (!Number.isSafeInteger(pockets)) throw new Error("The packing crate count is too large.");
    return { crateTypeId, quantity, expectedAvailable: row.available, pocketCount: row.pocketCount };
  });
  if (crates > looseBottles) throw new Error("Check how many packing crates actually went out.");
  return { items, crates, pockets, looseBottles };
}
