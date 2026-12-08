import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { depotSalesReadiness, readDepotOriginalPilotAccess } from "@/lib/businesses/sales-availability";

type DepotClient = Awaited<ReturnType<typeof createClient>>;

// React Server Component request scope only. Do not use from mutations,
// Vercel/Next persistent caches, or as a replacement for route-specific authorization.
export const getDepotPageSession = cache(async () => {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  return { supabase, user, authError: error };
});

export const readDepotPageMemberships = cache(async (client: DepotClient) =>
  client.rpc("list_my_businesses_for_setup"));

export const readPageOriginalPilotAccess = cache(readDepotOriginalPilotAccess);
export const readPageSalesReadiness = cache(depotSalesReadiness);

export const depotPageSalesAvailable = cache(async (client: DepotClient, businessId: string) => {
  const pilot = await readPageOriginalPilotAccess(client, businessId);
  return pilot === "ready" ||
    (pilot === "not_selected" && (await readPageSalesReadiness(client, businessId)) === "ready");
});

export const readDepotPageReturnAccess = cache(async (client: DepotClient, businessId: string) =>
  client.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }));
