import type { BreweryCounts } from "./brewery-surplus-empty-stock.ts";

export type BreweryCode = keyof BreweryCounts;
export type EmptyDetail = { id: string; name: string; quantity: number; detail?: string | null };
export type ClassifiedEmptyDetail = EmptyDetail & { family: string | null };
export type BreweryEmptyDetails = {
  crates: EmptyDetail[] | null;
  bottles: EmptyDetail[] | null;
};

function brewery(family: string | null): BreweryCode | "unassigned" {
  if (family === "NB") return "NB";
  if (family === "IB" || family === "International Breweries") return "IB";
  if (family === "GN" || family === "Guinness") return "GN";
  return "unassigned";
}

export function groupBreweryEmptyDetails({
  crates, bottles, bottleFamilies,
}: {
  crates: readonly ClassifiedEmptyDetail[] | null;
  bottles: readonly EmptyDetail[] | null;
  bottleFamilies: readonly { bottleType: string; family: string | null }[] | null;
}): Record<BreweryCode | "unassigned", BreweryEmptyDetails> {
  const exact = new Map<string, Set<BreweryCode | "unassigned">>();
  for (const row of bottleFamilies ?? []) {
    const entries = exact.get(row.bottleType) ?? new Set();
    entries.add(brewery(row.family));
    exact.set(row.bottleType, entries);
  }

  function bottleGroup(type: string) {
    const matches = exact.get(type);
    return matches?.size === 1 ? [...matches][0] : "unassigned";
  }

  function entriesFor(group: BreweryCode | "unassigned"): BreweryEmptyDetails {
    return {
      crates: crates?.filter(row => brewery(row.family) === group)
        .map(({ id, name, detail, quantity }) => ({ id, name, detail, quantity })) ?? null,
      bottles: bottles === null || bottleFamilies === null
        ? null : bottles.filter(row => bottleGroup(row.id) === group),
    };
  }
  return { NB: entriesFor("NB"), IB: entriesFor("IB"), GN: entriesFor("GN"), unassigned: entriesFor("unassigned") };
}
