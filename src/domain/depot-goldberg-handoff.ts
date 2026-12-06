import { isUuid } from "./ids.ts";

const record = (raw: unknown): raw is Record<string,unknown> =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw);
export function parseGoldbergHandoff(raw: unknown, businessId:string) {
  if (!record(raw) || raw.businessId !== businessId) return null;
  if (raw.state==="ready" && typeof raw.reviewToken==="string" && /^[0-9a-f]{64}$/.test(raw.reviewToken))
    return {state:"ready" as const,token:raw.reviewToken};
  if (raw.state==="posted" && typeof raw.productId==="string" && isUuid(raw.productId) && record(raw.snapshot))
    return {state:"posted" as const, productId:raw.productId, snapshot:raw.snapshot};
  return null;
}
