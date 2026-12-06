import "server-only";

import { randomUUID } from "node:crypto";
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
  return (await depotSalesReadiness(supabase, businessId)) === "ready";
}
