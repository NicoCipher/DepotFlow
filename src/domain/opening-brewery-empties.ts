export const OPENING_BREWERIES = {
  NB: "Nigerian Breweries",
  IB: "International Breweries",
  GN: "Guinness",
} as const;
export type OpeningBrewery = keyof typeof OPENING_BREWERIES;
export const openingBreweryCodes = Object.keys(OPENING_BREWERIES) as OpeningBrewery[];
