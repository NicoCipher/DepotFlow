"use server";

import { revalidatePath } from "next/cache";
import type { ActualReturn } from "@/domain/customer-return-intake";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function saveCustomerActualReturn(input: {
  businessId: string; customerId: string; actorId: string; requestId: string; date: string; plan: ActualReturn;
}): Promise<{ok: true} | {ok: false; retry: boolean; message: string}> {
  const {businessId,customerId,actorId,requestId,date,plan}=input;
  if (![businessId,customerId,actorId,requestId].every(isUuid) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !plan) {
    return {ok:false,retry:false,message:"Check the return details."};
  }
  const client=await createClient();
  const session=await client.auth.getUser();
  if(session.error||session.data.user?.id!==actorId) return {ok:false,retry:true,message:"Sign in to the same owner account to check this return."};
  // The new RPC is not in the current generated client schema yet. Its
  // complete request shape is deliberately restricted to these parameters.
  const rpc=client.rpc.bind(client) as unknown as (name:"record_customer_empty_intake",args:{
    p_business_id:string;p_customer_id:string;p_request_id:string;p_business_date:string;
    p_complete:ActualReturn["complete"];p_bare:ActualReturn["bare"];p_loose:ActualReturn["loose"];p_credits:ActualReturn["credits"];
  })=>Promise<{data:unknown;error:null|{code:string}}>;
  const result=await rpc("record_customer_empty_intake",{p_business_id:businessId,p_customer_id:customerId,p_request_id:requestId,p_business_date:date,
    p_complete:plan.complete,p_bare:plan.bare,p_loose:plan.loose,p_credits:plan.credits});
  if(result.error){
    if(result.error.code==="40001") return {ok:false,retry:false,message:"The balance changed. Reload the customer before recording."};
    if(result.error.code==="22023") return {ok:false,retry:false,message:"These counts or bottle matches could not be verified. Review the return."};
    return {ok:false,retry:true,message:"Return not confirmed. Check the same return before entering it again."};
  }
  if(!result.data||typeof result.data!=="object"||!("requestId" in result.data)||result.data.requestId!==requestId){
    return {ok:false,retry:true,message:"Return not confirmed. Check the same return before entering it again."};
  }
  const customerPath=`/businesses/${businessId}/customers/${customerId}`;
  revalidatePath(customerPath+"/pay");
  revalidatePath(customerPath+"/returns");
  revalidatePath(customerPath+"/returns/receive");
  return {ok:true};
}
