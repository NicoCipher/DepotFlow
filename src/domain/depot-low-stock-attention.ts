import { isUuid } from "./ids.ts";

// One bounded response on Home; never infer that a truncated depot has no
// low stock. The Stock page remains the source for viewing every drink.
export const DEPOT_HOME_STOCK_LIMIT = 250;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stockInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) &&
    value >= 0 && value <= 2_147_483_647;
}

export function isMeasuredDepotLowStock(stock: unknown, units: unknown): boolean {
  return stockInteger(stock) && stockInteger(units) && units > 0 && stock <= units;
}

/** Count only recorded quantities of the depot's active returnable-crate
 * drinks. A missing/hidden stock relation proves neither zero nor uncounted. */
export function depotLowStockCount(businessId: string, rows: unknown, expectedCount: unknown): number | null {
  if (!isUuid(businessId) || !Array.isArray(rows) || expectedCount !== rows.length ||
    rows.length > DEPOT_HOME_STOCK_LIMIT) return null;

  const seen = new Set<string>();
  let count = 0;
  for (const row of rows) {
    if (!record(row) || row.business_id !== businessId || row.is_active !== true ||
      row.bottles_returnable !== true || typeof row.id !== "string" || !isUuid(row.id) ||
      !stockInteger(row.bottles_per_crate) || row.bottles_per_crate === 0) return null;

    const id = row.id.toLowerCase();
    if (seen.has(id)) return null;
    seen.add(id);
    if (row.stock === null) continue;
    if (!record(row.stock) || row.stock.product_id !== row.id || !stockInteger(row.stock.total_bottles)) {
      return null;
    }
    if (isMeasuredDepotLowStock(row.stock.total_bottles, row.bottles_per_crate)) count += 1;
  }
  return count;
}
