import { nairaInputToKobo } from "./checkout-kobo.ts";

type SaleMoneyRow = { business_id: string | null; total_amount: unknown; paid_amount: unknown };

function rowKobo(value: unknown) {
  // PostgREST numeric columns may render as a number or an exact decimal string.
  if (typeof value !== "number" && typeof value !== "string") throw new Error("Invalid amount");
  return nairaInputToKobo(String(value));
}

/** Refuse partial, foreign, or malformed days. Sum in integer kobo and only
 * convert for the existing dashboard formatter after all rows reconcile. */
export function summarizeDepotSalesDay(
  businessId: string, rows: readonly SaleMoneyRow[] | null, expectedCount: number | null,
) {
  if (!rows || expectedCount !== rows.length || rows.length > 1000) return null;
  let valueKobo = BigInt(0);
  let paidKobo = BigInt(0);
  try {
    for (const row of rows) {
      if (row.business_id !== businessId) return null;
      const value = rowKobo(row.total_amount);
      const paid = rowKobo(row.paid_amount);
      if (paid > value) return null;
      valueKobo += value;
      paidKobo += paid;
    }
  } catch {
    return null;
  }
  return {count: rows.length, value: Number(valueKobo) / 100, paid: Number(paidKobo) / 100};
}
