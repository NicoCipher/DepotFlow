import "server-only";
import type { BreweryCounts } from "@/domain/brewery-surplus-empty-stock";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Rpc = {
  (name: "owner_brewery_surplus_empty_stock", args: { p_business_id: string; p_include_returns: boolean; p_offset?: number }): Result;
  (name: "record_brewery_surplus_empty_stock", args: {
    p_business_id: string; p_intake_request_id: string; p_surplus: BreweryCounts;
  }): Result;
};
type Result = Promise<{ data: unknown; error: { code?: string } | null }>;

// Opt-in candidate; remove the narrow bridge once the deployed types include the RPCs.
export const brewerySurplusRpc = (client: Client) => client.rpc.bind(client) as unknown as Rpc;
