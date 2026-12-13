import type { PendingDepotCrateCount } from "./depot-crate-count-recovery.ts";
import { readDepotCrateCountRecovery } from "./depot-crate-count-recovery.ts";
import { reserveDepotCrateCount } from "./depot-crate-count-session.ts";

type Scope = Pick<PendingDepotCrateCount, "ownerId" | "depotId">;
type LookupArgs = { p_business_id: string; p_request_id: string };
type WriteArgs = LookupArgs & {
  p_crate_type_id: string; p_quantity: number; p_expected_quantity: number; p_business_date: string;
};
type CountRPC = {
  write: (args: WriteArgs) => Promise<unknown>;
  lookup: (args: LookupArgs) => Promise<unknown>;
};
type Recovery = { kind: "recorded"; receipt: unknown } | { kind: "awaiting_receipt" };

export async function checkDepotCrateCountReceipt(
  lookup: CountRPC["lookup"], count: PendingDepotCrateCount,
): Promise<Recovery> {
  try {
    const receipt = await lookup({ p_business_id: count.depotId, p_request_id: count.requestId });
    if (readDepotCrateCountRecovery(receipt, count).kind === "recorded")
      return { kind: "recorded", receipt };
  } catch {
    // Lookup failure carries no evidence that a write did not happen.
  }
  return { kind: "awaiting_receipt" };
}

export async function submitReviewedDepotCrateCount(
  storage: Parameters<typeof reserveDepotCrateCount>[0],
  locks: Parameters<typeof reserveDepotCrateCount>[1],
  scope: Scope, candidate: PendingDepotCrateCount, rpc: CountRPC,
): Promise<Recovery | { kind: "blocked" } | { kind: "held"; count: PendingDepotCrateCount }> {
  const reservation = await reserveDepotCrateCount(storage, locks, scope, candidate);
  if (reservation.kind !== "reserved") return reservation;
  const { count } = reservation;
  try {
    await rpc.write({
      p_business_id: count.depotId, p_request_id: count.requestId, p_crate_type_id: count.crateTypeId,
      p_quantity: count.quantity, p_expected_quantity: count.expectedQuantity, p_business_date: count.businessDate,
    });
  } catch {
    return { kind: "awaiting_receipt" };
  }
  // The write RPC does not return the business date. Only the immutable
  // receipt lookup establishes that every reviewed value was recorded.
  return checkDepotCrateCountReceipt(rpc.lookup, count);
}
