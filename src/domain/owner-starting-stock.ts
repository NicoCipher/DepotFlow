import type { Json } from "@/types/database";

export type OwnerStartingStock =
  | { state: "ready"; token: string; count: number }
  | { state: "posted"; count: number }
  | { state: "blocked" | "unavailable" };

export function parseOwnerStartingStock(raw: Json, businessId: string): OwnerStartingStock | null {
  if (!raw || Array.isArray(raw) || typeof raw !== "object" || raw.businessId !== businessId) return null;
  if (raw.state === "blocked" || raw.state === "unavailable") return { state: raw.state };
  if (typeof raw.count !== "number" || !Number.isInteger(raw.count) || raw.count < 1 || raw.count > 250) return null;
  if (raw.state === "posted") return { state: "posted", count: raw.count };
  if (raw.state === "ready" && typeof raw.reviewToken === "string" && /^[a-f0-9]{64}$/.test(raw.reviewToken)) {
    return { state: "ready", token: raw.reviewToken, count: raw.count };
  }
  return null;
}
