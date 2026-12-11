import "server-only";

import { resolveOriginalSalesPreflight } from "@/domain/depot-sales-preflight";

import { randomUUID } from "node:crypto";
import { EXACT_CHECKOUT_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION, type ExactCheckoutPriceVersion } from "@/domain/exact-checkout-review";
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

/** An older schema exposes the v3 capability only. Unexpected failures fail
 * closed rather than guessing which charge an operator has reviewed. */
export async function readDepotCheckoutPriceVersion(client:SupabaseClient,businessId:string):Promise<ExactCheckoutPriceVersion|null> {
  const {data,error}=await client.rpc("depot_exact_checkout_price_version",{p_business_id:businessId});
  if(!error) return data===EXACT_CHECKOUT_PRICE_VERSION || data===LEGACY_BASKET_PRICE_VERSION ? data : null;
  if(error.code==="PGRST202" || error.code==="42883")
    return await readExactDepotCheckout(client,businessId) ? LEGACY_BASKET_PRICE_VERSION : null;
  return null;
}


// Scoped to request-cached page availability, never the write/recovery actions.
// Leave off until the additive, compatible RPC is verified on the same database.
export function readOriginalPagePreflight(
  client: SupabaseClient,
  businessId: string,
  sessionOwnerId: string,
) {
  return resolveOriginalSalesPreflight(
    process.env.DEPOTFLOW_SALES_ENTRY_PREFLIGHT === "true",
    () => client.rpc("read_depot_original_checkout_preflight", {
      p_business_id: businessId,
      p_session_owner_id: sessionOwnerId,
    }),
    () => readDepotOriginalPilotAccess(client, businessId),
  );
}
