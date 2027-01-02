import "server-only";

import { randomUUID } from "node:crypto";
import { isExactCheckoutPriceVersion, LEGACY_BASKET_PRICE_VERSION, type ExactCheckoutPriceVersion } from "@/domain/exact-checkout-review";
import { readIssuedCrateCapability } from "@/domain/issued-crate-release-capability";
import { isUuid } from "@/domain/ids";
import type { createClient } from "@/lib/supabase/server";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * A new checkout needs both the write gate and its read/close recovery RPC.
 * A healthy lookup on a fresh reference is read-only; never close or persist
 * this probe. The checkout action independently checks the real request.
 */
export async function depotSalesReadiness(
  supabase: SupabaseClient,
  businessId: string,
): Promise<"ready" | "sales_off" | "recovery_unavailable"> {
  const gate = await supabase.rpc("can_record_business_sale", { p_business_id: businessId });
  if (gate.error || gate.data !== true) return "sales_off";

  const recovery = await supabase.rpc("check_business_sale_request", {
    p_business_id: businessId,
    p_request_id: randomUUID(),
    p_close: false,
  });
  const status = recovery.data;
  if (recovery.error || !status || typeof status !== "object" || Array.isArray(status) ||
      status.status !== "unknown") return "recovery_unavailable";
  return "ready";
}

export async function depotSalesAvailable(
  supabase: SupabaseClient,
  businessId: string,
): Promise<boolean> {
  const pilot=await readDepotOriginalPilotAccess(supabase,businessId);
  return pilot==="ready" || (pilot==="not_selected" && (await depotSalesReadiness(supabase,businessId))==="ready");
}

export async function readDepotOriginalPilotAccess(
  supabase:SupabaseClient,businessId:string,
):Promise<"ready"|"paused"|"not_selected"|"unavailable"> {
  const {data,error}=await supabase.rpc("depot_original_checkout_access",{p_business_id:businessId});
  if(error) return "unavailable";
  if(data==="not_selected"||data==="paused") return data;
  if(data!=="ready") return "unavailable";
  // The selected checkout needs its own full-payment recovery API.
  // A never-used reference reads state only; it is never closed by this probe.
  const recovery=await supabase.rpc("check_business_deposit_sale_request",{
    p_business_id:businessId,p_request_id:randomUUID(),p_close:false,
  });
  const result=recovery.data;
  return !recovery.error && result && typeof result==="object" && !Array.isArray(result) && result.status==="unknown"
    ? "ready" : "paused";
}

/** Missing on older deployments. The writer independently fences pricing
 * changes; a stale tab cannot write using a quote from a different version. */
export async function readExactDepotCheckout(client:SupabaseClient,businessId:string) {
  const {data,error} = await client.rpc("can_use_exact_depot_checkout",{p_business_id:businessId});
  return !error && data === true;
}

export async function readDepotLooseRetailAvailability(client:SupabaseClient,businessId:string) {
  if (!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("depot_loose_retail_price_available",{p_business_id:businessId});
    return !error && data===true;
  } catch { return false; }
}

/** An older schema exposes the v3 capability only. Unexpected failures fail
 * closed rather than guessing which charge an operator has reviewed. */
export async function readDepotCheckoutPriceVersion(client:SupabaseClient,businessId:string):Promise<ExactCheckoutPriceVersion|null> {
  const {data,error}=await client.rpc("depot_exact_checkout_price_version",{p_business_id:businessId});
  if(!error) return isExactCheckoutPriceVersion(data) ? data : null;
  if(error.code==="PGRST202" || error.code==="42883")
    return await readExactDepotCheckout(client,businessId) ? LEGACY_BASKET_PRICE_VERSION : null;
  return null;
}

export async function readEmptiesSettlementAvailability(
  supabase: SupabaseClient,
  businessId: string,
): Promise<boolean> {
  if (!isUuid(businessId)) return false;
  try {
    const gate=await supabase.rpc("owner_empties_settlement_available",{p_business_id:businessId});
    return !gate.error&&gate.data===true;
  } catch {
    // Ordinary checkout remains available if the add-on gate is absent.
    return false;
  }
}


/** Use the signed owner client; an absent migration must not break older depots. */
export async function readDepotIssuedCrateCapability(client:SupabaseClient,businessId:string) {
  try {
    if (isUuid(businessId)) {
      return readIssuedCrateCapability(await client.rpc("owner_issued_crate_checkout_capability", {p_business_id:businessId}));
    }
  } catch {
    // This is an optional capability, not the ordinary checkout gate.
  }
  return {canRecord:false,canReadReceipt:false};
}


export async function readDepotIssuedCrateExactAvailability(
  client:SupabaseClient,businessId:string,version:ExactCheckoutPriceVersion,
):Promise<boolean> {
  if(!isUuid(businessId) || !isExactCheckoutPriceVersion(version)) return false;
  try {
    const {data,error}=await client.rpc("owner_issued_crate_exact_capability",{
      p_business_id:businessId,p_price_version:version,
    });
    return !error&&data===true;
  } catch { return false; }
}

/** Only advertise a combinations writer that the signed database can use.
 * Old schemas and access failures keep the existing checkout restriction. */
export async function readSplitOwedEmptiesAvailability(client:SupabaseClient,businessId:string) {
  if (!isUuid(businessId)) return false;
  try {
    const { data, error }=await client.rpc("owner_split_owed_empties_available",{p_business_id:businessId});
    return !error && data===true;
  } catch { return false; }
}

/** Hidden when the full list writer is not installed. */
export async function readBareCrateCheckoutAvailability(client:SupabaseClient,businessId:string) {
  if(!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("owner_bare_crate_checkout_available",{p_business_id:businessId});
    return !error&&data===true;
  } catch { return false; }
}

/** Fail-closed probe for #130 extra-empties checkout integration.
 * Returns false on current schemas until the candidate SQL and gate are enabled. */
export async function readExtraEmptiesCheckoutAvailability(client:SupabaseClient,businessId:string) {
  if(!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("can_use_checkout_extra_empties",{p_business_id:businessId});
    return !error&&data===true;
  } catch { return false; }
}

/** Ordinary carry crates appear only when their exact scoped RPC is installed. */
export async function readOrdinaryBareCrateCheckoutAvailability(client:SupabaseClient,businessId:string) {
  if(!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("owner_ordinary_bare_crate_checkout_available",{p_business_id:businessId});
    return !error&&data===true;
  } catch { return false; }
}

export async function readDepotDepositAgreementAvailability(client:SupabaseClient,businessId:string):Promise<boolean> {
  if(!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("owner_deposit_agreement_available",{p_business_id:businessId});
    return !error&&data===true;
  } catch { return false; }
}

/** Computed from the existing owner checkout and deposit availability.
 * An older schema returns false; no new owner setting is required. */
export async function readCombinedCarryDepositAvailability(supabase:SupabaseClient,businessId:string) {
  const {data,error}=await supabase.rpc("owner_combined_carry_deposit_checkout_available",{p_business_id:businessId});
  return !error && data===true;
}

/** Older databases lack this exact writer. No new operational switch. */
export async function readMixedPreviousBalanceAvailability(client:SupabaseClient,businessId:string):Promise<boolean> {
  if(!isUuid(businessId)) return false;
  try {
    const {data,error}=await client.rpc("can_use_checkout_mixed_previous_balance",{p_business_id:businessId});
    return !error&&data===true;
  } catch { return false; }
}
