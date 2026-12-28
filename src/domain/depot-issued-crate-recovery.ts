import { isUuid } from "./ids.ts";
import { MAX_TENDER_NAIRA } from "./sale-tenders.ts";

export const syntheticIssuedCrateDepot = "a7410000-0000-4000-9000-000000000001";

/** Separate from the other checkout rehearsal. A hosted URL, deployment flag,
 * query parameter, or even another synthetic depot must never open this path. */
export function canRehearseIssuedCrateSale(input: {
  disposable: unknown; supabaseUrl: unknown; ci: unknown; writes: unknown; businessId: unknown;
}) {
  return input.disposable === "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" &&
    input.supabaseUrl === "http://127.0.0.1:54321" && input.ci === "true" &&
    input.writes === "I_VERIFY_SYNTHETIC_CRATE_SALE_ONLY" &&
    input.businessId === syntheticIssuedCrateDepot;
}

const integer = (value: unknown, min: number, max = MAX_TENDER_NAIRA): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

type PendingFacts = {
  receivedCash: number; receivedTransfer: number; amount: number;
  crateTypeId: string; family: string; pocketCount: number;
};

/** Only a complete, matching readback can clear the pending request. A saved
 * general sale status alone is insufficient for this particular receipt. */
export function readIssuedCrateSaleRecovery(value: unknown, expected: PendingFacts) {
  const source = record(value);
  if (!source || source.status !== "saved" || typeof source.saleId !== "string" || !isUuid(source.saleId))
    return null;
  const change = record(source.unpaidCashChange);
  const crate = record(source.extraEmptyCrate);
  if (!change || !crate ||
      !integer(change.receivedCash, 1) || !integer(change.receivedTransfer, 1) ||
      !integer(change.amount, 1, change.receivedCash - 1) ||
      change.receivedCash + change.receivedTransfer > MAX_TENDER_NAIRA ||
      change.receivedCash !== expected.receivedCash || change.receivedTransfer !== expected.receivedTransfer ||
      change.amount !== expected.amount || crate.quantity !== 1 ||
      !integer(crate.pocketCount, 1, 120) || crate.pocketCount !== expected.pocketCount ||
      typeof crate.crateTypeId !== "string" || !isUuid(crate.crateTypeId) || crate.crateTypeId !== expected.crateTypeId ||
      typeof crate.family !== "string" || !crate.family.trim() || crate.family !== expected.family)
    return null;
  return {
    saleId: source.saleId,
    unpaidCashChange: { receivedCash: change.receivedCash, receivedTransfer: change.receivedTransfer, amount: change.amount },
    extraEmptyCrate: { crateTypeId: crate.crateTypeId, family: crate.family, pocketCount: crate.pocketCount, quantity: 1 as const },
  };
}

/** The RPC verifies its pinned ledger rows. The receipt reader additionally
 * binds those facts to the owner page's exact sale and net paid amount. */
export function readIssuedCrateOwnerReceipt(value: unknown, saleId: string, paid: number) {
  const source = record(value);
  if (!source || !isUuid(saleId) || source.status !== "saved" || source.saleId !== saleId)
    return { kind: "unavailable" } as const;
  if (source.unpaidCashChange == null && source.extraEmptyCrate == null)
    return { kind: "none" } as const;
  const change = record(source.unpaidCashChange);
  const crate = record(source.extraEmptyCrate);
  if (!change || !crate || !integer(paid, 1) ||
      !integer(change.receivedCash, 1) || !integer(change.receivedTransfer, 1) ||
      !integer(change.amount, 1, change.receivedCash - 1) ||
      change.receivedCash + change.receivedTransfer - change.amount !== paid ||
      change.receivedCash + change.receivedTransfer > MAX_TENDER_NAIRA ||
      crate.quantity !== 1 || !integer(crate.pocketCount, 1, 120) ||
      typeof crate.crateTypeId !== "string" || !isUuid(crate.crateTypeId) ||
      typeof crate.family !== "string" || !crate.family.trim())
    return { kind: "unavailable" } as const;
  return { kind: "verified", changeOwed: change.amount, pocketCount: crate.pocketCount } as const;
}
