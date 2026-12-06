import type { Json } from "@/types/database";
import { isUuid } from "./ids.ts";

export type StartingStockLine = {
  id: string; name: string; full: number; loose: number; pack: number; selling: number;
};

export type OwnerStartingStock =
  | { state: "ready"; token: string; count: number; deferredCount: number; items?: StartingStockLine[] }
  | { state: "posted"; count: number; deferredCount: number }
  | { state: "blocked" | "unavailable" };

const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

export function parseOwnerStartingStock(raw: Json, businessId: string): OwnerStartingStock | null {
  if (!raw || Array.isArray(raw) || typeof raw !== "object" || raw.businessId !== businessId) return null;
  if (raw.state === "blocked" || raw.state === "unavailable") return { state: raw.state };
  if (!whole(raw.count) || raw.count < 1 || raw.count > 250) return null;
  const deferredCount = raw.deferredCount === undefined ? 0 : raw.deferredCount;
  if (!whole(deferredCount) || raw.count + deferredCount > 250) return null;
  if (raw.state === "posted") return { state: "posted", count: raw.count, deferredCount };
  if (raw.state !== "ready" || typeof raw.reviewToken !== "string" || !/^[a-f0-9]{64}$/.test(raw.reviewToken)) return null;
  if (raw.items === undefined && raw.deferredCount === undefined) {
    return { state: "ready", token: raw.reviewToken, count: raw.count, deferredCount }; // Previous database version.
  }
  if (!Array.isArray(raw.items) || raw.items.length !== raw.count) return null;
  const items: StartingStockLine[] = [];
  for (const row of raw.items) {
    if (!row || Array.isArray(row) || typeof row !== "object" || typeof row.id !== "string" || !isUuid(row.id)
      || typeof row.name !== "string" || !row.name.trim() || !whole(row.full) || !whole(row.loose)
      || !whole(row.pack) || row.pack < 1 || row.pack > 120 || !whole(row.selling) || row.selling < 1
      || row.full * row.pack + row.loose < 1 || row.full * row.pack + row.loose > 2147483647) return null;
    items.push({ id: row.id, name: row.name, full: row.full, loose: row.loose, pack: row.pack, selling: row.selling });
  }
  if (new Set(items.map(row => row.id)).size !== items.length) return null;
  return { state: "ready", token: raw.reviewToken, count: raw.count, deferredCount, items };
}
