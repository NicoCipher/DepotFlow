import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { depotSalesReadiness, readOriginalPagePreflight } from "@/lib/businesses/sales-availability";

type DepotClient = Awaited<ReturnType<typeof createClient>>;

// React Server Component request scope only. Do not use from mutations,
// Vercel/Next persistent caches, or as a replacement for route-specific authorization.
export const getDepotPageSession = cache(async () => {
  const supabase = await createClient();
  // The membership RPC independently verifies its caller in PostgreSQL.
  // Start it beside Auth rather than making the owner wait for two
  // round trips; routes still require a verified user AND a matching membership.
  const [auth] = await Promise.all([
    supabase.auth.getUser(),
    readDepotPageMemberships(supabase),
  ]);
  return { supabase, user: auth.data.user, authError: auth.error };
});

export const readDepotPageMemberships = cache(async (client: DepotClient) =>
  client.rpc("list_my_businesses_for_setup"));

export const readPageOriginalPilotAccess = cache(async (client: DepotClient, businessId: string) => {
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user || supabase !== client) return "unavailable" as const;
  return readOriginalPagePreflight(client, businessId, user.id);
});
export const readPageSalesReadiness = cache(depotSalesReadiness);

export const depotPageSalesAvailable = cache(async (client: DepotClient, businessId: string) => {
  const pilot = await readPageOriginalPilotAccess(client, businessId);
  return pilot === "ready" ||
    (pilot === "not_selected" && (await readPageSalesReadiness(client, businessId)) === "ready");
});

export const readDepotPageReturnAccess = cache(async (client: DepotClient, businessId: string) =>
  client.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }));

