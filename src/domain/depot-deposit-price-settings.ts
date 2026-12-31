import { isUuid } from "./ids.ts";

type CrateOption = { id: string; name: string; pockets: number; family: string; physicalIdentity: string };
type CrateRate = { crateTypeId: string; pockets: number; physicalIdentity: string; completeAmount: number | null; crateOnlyAmount: number | null };
export type DepotDepositPriceSettings = {
  revision: number;
  bottleAmount: number | null;
  availableCrates: CrateOption[];
  crates: CrateRate[];
  packagingChanged: boolean;
};
const MAX_NAIRA = 2147483647;
const row = (x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x));
const rate = (x: unknown): x is number | null =>
  x === null || (typeof x === "number" && Number.isInteger(x) && x > 0 && x <= MAX_NAIRA);
export const isRateFingerprint = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{32}$/.test(x);
const pockets = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 120;
export function readDepotDepositPriceSettings(x: unknown): DepotDepositPriceSettings | null {
  if (!row(x) || typeof x.revision !== "number" || !Number.isSafeInteger(x.revision) || x.revision < 0 ||
      typeof x.packagingChanged !== "boolean" || !rate(x.bottleAmount) || !Array.isArray(x.availableCrates) || !Array.isArray(x.crates)) return null;
  const options: CrateOption[] = [];
  const byId = new Map<string, CrateOption>();
  for (const item of x.availableCrates) {
    if (!row(item) || typeof item.id !== "string" || !isUuid(item.id) || byId.has(item.id) ||
        typeof item.name !== "string" || !item.name.trim() || typeof item.family !== "string" ||
        !pockets(item.pockets) || !isRateFingerprint(item.physicalIdentity)) return null;
    const option = { id:item.id, name:item.name, family:item.family, pockets:item.pockets, physicalIdentity:item.physicalIdentity };
    options.push(option);
    byId.set(option.id, option);
  }
  const crates: CrateRate[] = [];
  const seen = new Set<string>();
  for (const item of x.crates) {
    if (!row(item) || typeof item.crateTypeId !== "string" || !isUuid(item.crateTypeId) || seen.has(item.crateTypeId) ||
        !pockets(item.pockets) || !isRateFingerprint(item.physicalIdentity) ||
        !rate(item.completeAmount) || !rate(item.crateOnlyAmount) || (item.completeAmount === null && item.crateOnlyAmount === null)) return null;
    crates.push({ crateTypeId:item.crateTypeId, pockets:item.pockets, physicalIdentity:item.physicalIdentity, completeAmount:item.completeAmount, crateOnlyAmount:item.crateOnlyAmount });
    seen.add(item.crateTypeId);
  }
  return { revision: x.revision, bottleAmount: x.bottleAmount, crates, availableCrates: options, packagingChanged: x.packagingChanged };
}

// Blank means not set (or remove this one setting); never treat zero or invalid input as blank.
export function parseDepositPrice(x: FormDataEntryValue | null): number | null | undefined {
  if (typeof x !== "string") return undefined;
  const value = x.trim();
  if (!value) return null;
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > MAX_NAIRA) return undefined;
  return Number(value);
}

// Standard full-set price is the empty crate plus each bottle. The saved rate
// is still explicit, so a custom complete-set price is supported separately.
export function fixedCompleteDepositPrice(bottle: number | null, bareCrate: number | null, pocketCount: number): number | null {
  if (!rate(bottle) || !rate(bareCrate) || bottle === null || bareCrate === null || !pockets(pocketCount)) return null;
  const total = bareCrate + bottle * pocketCount;
  return rate(total) ? total : null;
}
