import { createClient } from "@/lib/supabase/server";

type DepotClient = Awaited<ReturnType<typeof createClient>>;
export function customerEmptiesRpc(client: DepotClient){
  return client.rpc.bind(client) as unknown as (
    name:"can_record_customer_empty_intake"|"can_record_customer_return_v2"|"owner_customer_empty_intakes"|"preview_customer_empty_agreement",
    args:{p_business_id:string;p_customer_id?:string}
  )=>Promise<{data:unknown;error:unknown}>;
}
