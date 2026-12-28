import { isUuid } from "./ids.ts";

export type DepotCrateSellingPrice = {
  id: string;
  name: string;
  size: string | null;
  price: number | null;
  revision: string | null;
  needsFirstPrice?: boolean;
};

function savedPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= 0 && value <= 2147483647;
}

export function readDepotCrateSellingPrices(json: unknown): DepotCrateSellingPrice[] | null {
  if (!Array.isArray(json)) return null;
  const records: DepotCrateSellingPrice[] = [];
  const ids = new Set<string>();
  for (const value of json) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { id, name, size, price, revision, needsFirstPrice } = value as Record<string, unknown>;
    if (typeof id !== "string" || !isUuid(id) || ids.has(id) ||
      typeof name !== "string" || !name.trim() ||
      (size !== null && typeof size !== "string") ||
      (price !== null && !savedPrice(price)) ||
      (needsFirstPrice !== undefined && typeof needsFirstPrice !== "boolean") ||
      (revision !== null && (typeof revision !== "string" || !isUuid(revision)))) return null;
    ids.add(id);
    records.push({ id, name, size, price, revision, ...(needsFirstPrice === undefined ? {} : { needsFirstPrice }) });
  }
  return records;
}

export function parseDepotPriceInput(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,9}$/.test(value)) return null;
  const price = Number(value);
  return savedPrice(price) && price % 50 === 0 ? price : null;
}

export function parseExpectedDepotPrice(value: unknown): number | null | undefined {
  if (value === "") return null;
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,9})$/.test(value)) return undefined;
  const price = Number(value);
  return savedPrice(price) ? price : undefined;
}
