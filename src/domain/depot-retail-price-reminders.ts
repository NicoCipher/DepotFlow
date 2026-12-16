import { isUuid } from "./ids.ts";

export function readRetailPriceReminderIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const ids = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || !isUuid(id) || ids.has(id)) return null;
    ids.add(id);
  }
  return [...ids];
}

export function needsRetailPriceReminder(price: number | null, marked: boolean) {
  return marked && (price === null || price === 0);
}
