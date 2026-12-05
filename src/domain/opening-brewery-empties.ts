import { isUuid } from "./ids.ts";

export const OPENING_BREWERIES = {
  NB: "Nigerian Breweries",
  IB: "International Breweries",
  GN: "Guinness",
} as const;
export type OpeningBrewery = keyof typeof OPENING_BREWERIES;
export type BreweryEmptyCount = { brewery: OpeningBrewery; quantity: number | null; revision: string | null };
export const openingBreweryCodes = Object.keys(OPENING_BREWERIES) as OpeningBrewery[];

export function parseOpeningBreweryEmpties(data: unknown): BreweryEmptyCount[] | null {
  if (!Array.isArray(data) || data.length !== openingBreweryCodes.length) return null;
  const rows: BreweryEmptyCount[] = [];
  for (const brewery of openingBreweryCodes) {
    const matches = data.filter(x => x && typeof x === "object" && x.brewery === brewery);
    if (matches.length !== 1) return null;
    const { quantity, revision } = matches[0];
    if (quantity === null ? revision !== null :
      (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 2147483647 ||
        typeof revision !== "string" || !isUuid(revision))) return null;
    rows.push({ brewery, quantity, revision });
  }
  return rows;
}
