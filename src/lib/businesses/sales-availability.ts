import "server-only";

import type { createClient } from "@/lib/supabase/server";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/** A navigation affordance only. The checkout page and writer independently
 * enforce the authoritative sales gate; a failed lookup never offers the link. */
export async function depotSalesAvailable(
  supabase: SupabaseClient,
  businessId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc(
    "can_record_business_sale", { p_business_id: businessId },
  );
  return !error && data === true;
}
