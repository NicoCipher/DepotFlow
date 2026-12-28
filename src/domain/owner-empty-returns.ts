import type { Json } from "@/types/database";

export type EmptyReturnItem = {
  brewery: "NB" | "IB" | "GN";
  key: string;
  label: string;
  quantity: number;
  kind: "complete" | "crate" | "bottle";
  disposition: "exact" | "brewery_pool" | "unlinked";
};

export type OwnerEmptyReturnHandoff =
  | { state: "ready"; token: string; items: EmptyReturnItem[] }
  | { state: "posted"; items: EmptyReturnItem[] }
  | { state: "blocked"; reason: string };

export function parseOwnerEmptyReturnHandoff(raw: Json, businessId: string): OwnerEmptyReturnHandoff | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.businessId !== businessId) return null;
  if (raw.state === "blocked" && typeof raw.reason === "string") return { state: "blocked", reason: raw.reason };
  if (!Array.isArray(raw.items) || raw.items.length > 750) return null;
  const items: EmptyReturnItem[] = [];
  const used = new Set<string>();
  for (const row of raw.items) {
    if (!row || typeof row !== "object" || Array.isArray(row)
        || !isBrewery(row.brewery)
        || typeof row.label !== "string" || !row.label || typeof row.key !== "string"
        || typeof row.quantity !== "number" || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 2147483647
        || (row.kind !== "complete" && row.kind !== "crate" && row.kind !== "bottle")
        || !row.key.startsWith(row.kind + ":")
        || (row.disposition !== "exact" && row.disposition !== "brewery_pool" && row.disposition !== "unlinked")
        || (row.kind === "complete") !== (row.disposition === "brewery_pool")
        || used.has(row.brewery + ":" + row.key)) return null;
    used.add(row.brewery + ":" + row.key);
    items.push({ brewery:row.brewery, key:row.key, label:row.label, quantity:row.quantity, kind:row.kind, disposition:row.disposition });
  }
  if (raw.state === "posted") return { state: "posted", items };
  if (raw.state === "ready" && typeof raw.token === "string" && /^[a-f0-9]{64}$/.test(raw.token)) {
    return { state: "ready", token: raw.token, items };
  }
  return null;
}

function isBrewery(x: unknown): x is EmptyReturnItem["brewery"] { return x === "NB" || x === "IB" || x === "GN"; }
