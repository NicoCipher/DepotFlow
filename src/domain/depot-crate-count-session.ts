import { withBoundedSaleDraftLock } from "./sale-draft-lock.ts";
import { depotCrateCountStorageKey, readPendingDepotCrateCount, readDepotCrateCountRecovery,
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
 * owner acknowledges it. A lookup alone never consumes the recovery marker. */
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
          readDepotCrateCountRecovery(receipt, current.count).kind !== "recorded") return;
      storage.removeItem(key);
      cleared = storage.getItem(key) === null;
    });
  } catch {
    return false;
  }
  return cleared;
}
