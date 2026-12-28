import { isUuid } from "./ids.ts";
import { openingBreweryCodes, type OpeningBrewery } from "./opening-brewery-empties.ts";

const kinds = ["complete", "crate", "bottle"] as const;
export type ReturnKind = typeof kinds[number];
export type ReturnOption = { key: string; brewery: OpeningBrewery; kind: ReturnKind; label: string };
export type ReturnCounts = Partial<Record<OpeningBrewery, Record<string, number>>>;
export type OpeningReturns = { version: number; revision: string | null; counts: ReturnCounts; options: ReturnOption[]; legacyNeedsRecount: boolean };
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
export function parseReturnQuantity(s: string): number | null {
  return /^[0-9]{1,9}$/.test(s) ? Number(s) : null;
}
export function parseOpeningReturns(x: unknown): OpeningReturns | null {
  if (!object(x) || typeof x.version !== "number" || !Number.isSafeInteger(x.version) || x.version < 1 ||
    (x.revision !== null && (typeof x.revision !== "string" || !isUuid(x.revision))) ||
    !object(x.counts) || !Array.isArray(x.options) || typeof x.legacyNeedsRecount !== "boolean") return null;
  const options: ReturnOption[] = [];
  for (const o of x.options) {
    if (!object(o) || typeof o.key !== "string" || !openingBreweryCodes.includes(o.brewery as OpeningBrewery) ||
      !kinds.includes(o.kind as ReturnKind) || !o.key.startsWith(o.kind + ":") || typeof o.label !== "string" ||
      !o.label || options.some(a => a.key === o.key)) return null;
    options.push(o as ReturnOption);
  }
  for (const [b, counts] of Object.entries(x.counts)) {
    if (!openingBreweryCodes.includes(b as OpeningBrewery) || !object(counts)) return null;
    for (const [k, n] of Object.entries(counts)) {
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0 || n > 999999999 ||
          !options.some(o => o.key === k && o.brewery === b)) return null;
    }
  }
  if ((x.revision === null) !== (Object.keys(x.counts).length === 0)) return null;
  return { version: x.version, revision: x.revision, counts: x.counts as ReturnCounts, options, legacyNeedsRecount: x.legacyNeedsRecount };
}

export function summarizeReturns(counts: ReturnCounts) {
  const totals = {complete: 0, crate: 0, bottle: 0};
  for (const rows of Object.values(counts)) for (const [key, n] of Object.entries(rows)) {
    const kind = key.split(":")[0] as ReturnKind;
    if (kinds.includes(kind)) totals[kind] += n;
  }
  return totals;
}
