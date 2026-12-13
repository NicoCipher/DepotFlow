import { isUuid } from "./ids.ts";

/** A server-side setting names exactly one depot; no query can opt in. */
export function isConfiguredPackingAccountDepot(businessId: string, configured: unknown): boolean {
  return typeof configured === "string" && isUuid(configured) && isUuid(businessId) &&
    configured.toLowerCase() === businessId.toLowerCase();
}

/** Issuance needs both server settings; pausing it leaves account and recovery access intact. */
export function isConfiguredPackingSalesDepot(businessId:string,account:unknown,issuance:unknown):boolean {
  return isConfiguredPackingAccountDepot(businessId,account) && isConfiguredPackingAccountDepot(businessId,issuance);
}

/** Combining deposits is a separate named-depot pilot, never enabled by
 * the ordinary carry-crate issuance setting alone. */
export function isConfiguredPackingCombinedDepositsDepot(
  businessId:string,account:unknown,issuance:unknown,combined:unknown,
):boolean {
  return isConfiguredPackingSalesDepot(businessId,account,issuance) &&
    isConfiguredPackingAccountDepot(businessId,combined);
}

export type PackingAccountRpc = "owner_packing_account_summary" | "owner_read_registered_packing_account";

export function packingAccountRpc(
  businessId: string, configured: unknown, scopedRehearsal: boolean,
): PackingAccountRpc | null {
  if (isConfiguredPackingAccountDepot(businessId, configured)) return "owner_read_registered_packing_account";
  return scopedRehearsal ? "owner_packing_account_summary" : null;
}
