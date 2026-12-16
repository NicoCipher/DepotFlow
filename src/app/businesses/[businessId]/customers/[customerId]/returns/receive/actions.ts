"use server";

import { revalidatePath } from "next/cache";
import type { ActualReturn, EmptyAgreement, CrateReturnCredit } from "@/domain/customer-return-intake";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function saveCustomerActualReturn(input: {
  businessId: string; customerId: string; actorId: string; requestId: string; date: string; plan: ActualReturn; agreement?: EmptyAgreement; version?: 2; crateCredit?: CrateReturnCredit;
}): Promise<{ok: true;stockPosted: boolean} | {ok: false; retry: boolean; message: string}> {
  const {businessId,customerId,actorId,requestId,date,plan,agreement,version,crateCredit}=input;
  if (![businessId,customerId,actorId,requestId].every(isUuid) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !plan) {
    return {ok:false,retry:false,message:"Check the return details."};
  }
  if ((version!==undefined&&version!==2)||(version===2&&agreement)||(version!==2&&crateCredit)) {
    return {ok:false,retry:false,message:"Check which return is being recorded."};
  }
  const client=await createClient();
  const session=await client.auth.getUser();
  if(session.error||session.data.user?.id!==actorId) return {ok:false,retry:true,message:"Sign in to the same owner account to check this return."};
  // The new RPC is not in the current generated client schema yet. Its
  // complete request shape is deliberately restricted to these parameters.
  type SharedArgs = {
    p_business_id:string;p_customer_id:string;p_request_id:string;p_business_date:string;
    p_complete:ActualReturn["complete"];p_bare:ActualReturn["bare"];p_loose:ActualReturn["loose"];
  };
  const rpc=client.rpc.bind(client) as unknown as {
    (name:"record_customer_return_v2",args:SharedArgs & {p_bottle_credits:ActualReturn["credits"];p_crate_credit:CrateReturnCredit|null}):Promise<{data:unknown;error:null|{code:string;message?:string}}>;
    (name:"record_customer_empty_intake",args:SharedArgs & {p_credits:ActualReturn["credits"]}):Promise<{data:unknown;error:null|{code:string;message?:string}}>;
    (name:"record_customer_empty_intake_by_agreement",args:SharedArgs & {p_expected:EmptyAgreement["expected"];p_reason:string}):Promise<{data:unknown;error:null|{code:string;message?:string}}>;
  };
  const args:SharedArgs={p_business_id:businessId,p_customer_id:customerId,p_request_id:requestId,p_business_date:date,
    p_complete:plan.complete,p_bare:plan.bare,p_loose:plan.loose};
  const result=version===2
    ? await rpc("record_customer_return_v2",{...args,p_bottle_credits:plan.credits,p_crate_credit:crateCredit??null})
    : agreement
    ? await rpc("record_customer_empty_intake_by_agreement",{...args,p_expected:agreement.expected,p_reason:agreement.reason})
    : await rpc("record_customer_empty_intake",{...args,p_credits:plan.credits});
  if(result.error){
    if(result.error.code==="40001" && (result.error.message==="Check the original deposit receipt for these bottles" ||
      result.error.message==="Check the original deposit receipt for these crates"))
      return {ok:false,retry:false,message:"These empties are tied to a refundable deposit. Use that sale’s deposit receipt."};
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
  if(version===2 && (!("stockPostingVersion" in result.data)||result.data.stockPostingVersion!==2)) {
    return {ok:false,retry:true,message:"Return not confirmed. Check the same return before entering it again."};
  }
  const stockPosted = version===2 || ("stockPosted" in result.data && result.data.stockPosted === true);
  if (stockPosted) {
    revalidatePath(`/businesses/${businessId}/stock`);
    revalidatePath(`/businesses/${businessId}/stock/empties`);
    revalidatePath(`/businesses/${businessId}/stock/receive`);
  }
  return {ok:true,stockPosted};
}
