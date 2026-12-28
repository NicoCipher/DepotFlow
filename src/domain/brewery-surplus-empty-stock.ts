import { isUuid } from "./ids.ts";

export const breweries = ["NB", "IB", "GN"] as const;
export type Brewery = typeof breweries[number];
export const breweryLabels: Record<Brewery, string> = {
  NB: "Nigerian Breweries",
  IB: "International Breweries",
  GN: "Guinness",
};
export type BreweryCounts = Partial<Record<Brewery, number>>;
export type SurplusReturn = { requestId: string; customer: string; date: string; complete: BreweryCounts };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseBreweryCounts(input: unknown, max = Number.MAX_SAFE_INTEGER): BreweryCounts | null {
  if (!record(input)) return null;
  const counts: BreweryCounts = {};
  for (const key of Object.keys(input)) {
    const brewery = breweries.find((item) => item === key);
    const value = input[key];
    if (!brewery || typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) return null;
    counts[brewery] = value;
  }
  return counts;
}

export function parseBrewerySurplusRead(input: unknown): { totals: BreweryCounts; returns: SurplusReturn[] } | null {
  if (!record(input) || !Array.isArray(input.returns)) return null;
  const totals = parseBreweryCounts(input.totals);
  if (!totals) return null;
  const returns: SurplusReturn[] = [];
  for (const entry of input.returns) {
    if (!record(entry) || typeof entry.requestId !== "string" || !isUuid(entry.requestId) ||
        typeof entry.customer !== "string" || typeof entry.date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !Array.isArray(entry.complete) || !entry.complete.length) return null;
    const complete: BreweryCounts = {};
    for (const row of entry.complete) {
      if (!record(row) || typeof row.brewery !== "string") return null;
      const counts = parseBreweryCounts({ [row.brewery]: row.quantity }, 9999);
      const brewery = breweries.find((item) => item === row.brewery);
      if (!counts || !brewery || complete[brewery] !== undefined) return null;
      complete[brewery] = counts[brewery];
    }
    returns.push({ requestId: entry.requestId, customer: entry.customer, date: entry.date, complete });
  }
  return { totals, returns };
}
