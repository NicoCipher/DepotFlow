import { withBoundedSaleDraftLock } from "./sale-draft-lock.ts";
import { depotCrateCountStorageKey, readPendingDepotCrateCount, readDepotCrateCountRecovery, isClosedDepotCrateCount,
  type PendingDepotCrateCount } from "./depot-crate-count-recovery.ts";

type Scope = Pick<PendingDepotCrateCount, "ownerId" | "depotId">;
type CountStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Locks = Pick<LockManager, "request">;
type Reservation =
  | { kind: "reserved"; count: PendingDepotCrateCount }
  | { kind: "held"; count: PendingDepotCrateCount }
  | { kind: "blocked" };

function sameCount(a: PendingDepotCrateCount, b: PendingDepotCrateCount): boolean {
  return a.depotId === b.depotId && a.ownerId === b.ownerId && a.requestId === b.requestId &&
    a.crateTypeId === b.crateTypeId && a.expectedQuantity === b.expectedQuantity &&
    a.quantity === b.quantity && a.businessDate === b.businessDate;
}

/** Only a fresh reservation permits a caller to send one explicit write.
 * A held reservation, including the same request, permits lookup only. */
export async function reserveDepotCrateCount(
  storage: CountStorage, locks: Locks | undefined, scope: Scope, candidate: PendingDepotCrateCount,
): Promise<Reservation> {
  const key = depotCrateCountStorageKey(scope);
  if (!key || !locks) return { kind: "blocked" };
  const proposed = readPendingDepotCrateCount(JSON.stringify(candidate), scope);
  if (proposed.kind !== "pending") return { kind: "blocked" };
  let outcome: Reservation = { kind: "blocked" };
  try {
    await withBoundedSaleDraftLock(locks, key, () => {
      const current = readPendingDepotCrateCount(storage.getItem(key), scope);
      if (current.kind === "pending") {
        outcome = { kind: "held", count: current.count };
      } else if (current.kind === "empty") {
        storage.setItem(key, JSON.stringify(proposed.count));
        const persisted = readPendingDepotCrateCount(storage.getItem(key), scope);
        if (persisted.kind === "pending" && sameCount(persisted.count, proposed.count))
          outcome = { kind: "reserved", count: persisted.count };
      }
    });
  } catch {
    return { kind: "blocked" };
  }
  return outcome;
}

/** Call only after displaying the authenticated immutable receipt and the
 * owner acknowledges it, or after showing confirmed permanent cancellation.
 * A lookup alone never consumes the recovery marker. */
export async function acknowledgeDepotCrateCount(
  storage: CountStorage, locks: Locks | undefined, scope: Scope,
  reviewed: PendingDepotCrateCount, receipt: unknown,
): Promise<boolean> {
  const key = depotCrateCountStorageKey(scope);
  if (!key || !locks) return false;
  let cleared = false;
  try {
    await withBoundedSaleDraftLock(locks, key, () => {
      const current = readPendingDepotCrateCount(storage.getItem(key), scope);
      if (current.kind !== "pending" || !sameCount(current.count, reviewed) ||
          (readDepotCrateCountRecovery(receipt, current.count).kind !== "recorded" &&
            !isClosedDepotCrateCount(receipt, current.count))) return;
      storage.removeItem(key);
      cleared = storage.getItem(key) === null;
    });
  } catch {
    return false;
  }
  return cleared;
}

/** Invoke only after the owner chooses to cancel this unresolved count.
 * No automatic close on timeout, lookup failure, page leave or reload. */
export async function closeReviewedDepotCrateCount(
  storage: CountStorage, locks: Locks | undefined, scope: Scope, reviewed: PendingDepotCrateCount,
  close: (args: { p_business_id: string; p_request_id: string }) => Promise<unknown>,
): Promise<{ kind: "recorded" | "closed"; receipt: unknown } | { kind: "unresolved" | "blocked" }> {
  const key = depotCrateCountStorageKey(scope);
  if (!key || !locks) return { kind: "blocked" };
  let matches = false;
  try {
    await withBoundedSaleDraftLock(locks, key, () => {
      const current = readPendingDepotCrateCount(storage.getItem(key), scope);
      matches = current.kind === "pending" && sameCount(current.count, reviewed);
    });
  } catch {
    return { kind: "blocked" };
  }
  if (!matches) return { kind: "blocked" };
  try {
    const receipt = await close({ p_business_id: reviewed.depotId, p_request_id: reviewed.requestId });
    if (readDepotCrateCountRecovery(receipt, reviewed).kind === "recorded")
      return { kind: "recorded", receipt };
    if (isClosedDepotCrateCount(receipt, reviewed)) return { kind: "closed", receipt };
  } catch {
    // A lost close reply could represent either a committed cancellation or
    // no cancellation. Retain the marker; a later explicit close is idempotent.
  }
  return { kind: "unresolved" };
}
