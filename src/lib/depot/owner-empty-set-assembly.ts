import "server-only";
import type { SaveArgs } from "@/domain/owner-empty-set-submit";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Result = Promise<{data:unknown;error:{code?:string}|null}>;
type Rpc = {
  (name:"list_owner_empty_set_assembly_options", args:{p_business:string}):Result;
  (name:"review_owner_empty_set_assembly", args:{p_business:string;p_product:string}):Result;
  (name:"save_owner_empty_set_assembly", args:SaveArgs):Result;
  (name:"check_owner_empty_set_assembly", args:Pick<SaveArgs,"p_business"|"p_request">):Result;
};
export const ownerEmptySetsRpc = (client: Client) => client.rpc.bind(client) as unknown as Rpc;
