/** The money, crate and bottle ledgers are independent: never offset one against another. */
export function sumOwed(rows: readonly { quantity: number }[]): number {
  return rows.reduce((total, row) => total + Math.max(0, row.quantity), 0);
}

export function customerHasOutstanding(
  money: number,
  crates: number,
  bottles: number,
  held = 0,
): boolean {
  return money > 0 || crates > 0 || bottles > 0 || held > 0;
}

/** Return null for incomplete results; zero is only safe for a complete scoped read. */
export function readDirectoryObligations(
  businessId: string,
  customerIds: readonly string[],
  result: { data: readonly { business_id: string | null; customer_id: string; quantity: number }[] | null; count: number | null; error: unknown },
): ReadonlyMap<string, number> | null {
  if (result.error || !result.data || result.count !== result.data.length) return null;
  const requested = new Set(customerIds);
  const totals = new Map(customerIds.map(id => [id, 0]));
  for (const row of result.data) {
    if (row.business_id !== businessId || !requested.has(row.customer_id) ||
        !Number.isSafeInteger(row.quantity) || row.quantity < 0) return null;
    const next = (totals.get(row.customer_id) ?? 0) + row.quantity;
    if (!Number.isSafeInteger(next)) return null;
    totals.set(row.customer_id, next);
  }
  return totals;
}
