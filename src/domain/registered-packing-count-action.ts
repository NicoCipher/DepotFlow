import { isConfiguredPackingAccountDepot } from "./packing-account-access.ts";
import { readPackingCountRecovery, readPendingPackingCount } from "./packing-physical-crate-count.ts";

type Settings = { account: unknown; count: unknown; write: unknown };
type CountScope = { businessId: string; crateTypeId: string; ownerId: string };

export function registeredCountCommand(
  operation: "save" | "check", settings: Settings, scope: CountScope, proposal: unknown,
) {
  const { businessId, crateTypeId, ownerId } = scope;
  const enabled = (setting: unknown) => isConfiguredPackingAccountDepot(businessId, setting);
  if (!enabled(settings.account) || !enabled(settings.count) ||
      (operation === "save" && !enabled(settings.write))) return null;
  // Server actions accept untrusted input. The decoder only accepts the
  // signed owner's exact depot, and rebuilds the pending record by field.
  let serialized: string | undefined;
  try { serialized = JSON.stringify(proposal); } catch { return null; }
  if (typeof serialized !== "string") return null;
  const parsed = readPendingPackingCount(serialized, { depotId: businessId, ownerId });
  if (parsed.kind !== "packing" || parsed.pending.crateTypeId !== crateTypeId.toLowerCase()) return null;
  const pending = parsed.pending;
  return {
    pending,
    save: {
      p_business: pending.businessId, p_request: pending.requestId, p_type: pending.crateTypeId,
      p_date: pending.businessDate, p_total: pending.totalPhysical, p_ordinary: pending.ordinary,
      p_ordinary_revision: pending.ordinaryRevision, p_packing: pending.packing,
      p_packing_revision: pending.packingRevision,
    },
    check: { p_business_id: pending.businessId, p_request_id: pending.requestId },
  };
}

export function registeredCountActionReceipt(data: unknown, pending: NonNullable<ReturnType<typeof registeredCountCommand>>["pending"]) {
  const result = readPackingCountRecovery(data, pending);
  if (result.kind !== "recorded") return null;
  // Never forward the generic lookup's payload (which can also return
  // an ordinary-only record). Only expose this exact combined receipt.
  return {
    status: "recorded" as const, businessId: pending.businessId, requestId: pending.requestId,
    crateTypeId: pending.crateTypeId, previous: pending.ordinary, quantity: result.ordinary,
    businessDate: result.businessDate, reservedPacking: result.reservedPacking,
    totalPhysical: result.totalPhysical,
  };
}
