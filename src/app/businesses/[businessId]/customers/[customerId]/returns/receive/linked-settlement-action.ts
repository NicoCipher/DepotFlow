"use server";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function saveLinkedSettlement(input:{businessId:string;customerId:string;saleId:string;pickupId:string;bottles:unknown},_previous:string,form:FormData) {
  const {businessId,customerId,saleId,pickupId,bottles}=input;
  const reason=String(form.get("reason")??"").trim();
  if (![businessId,customerId,saleId,pickupId].every(isUuid) || reason.length<8 || reason.length>240)
    return "Review the sale and add a short reason.";
  const supabase=await createClient();
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if (authError || !user) return "Sign in again before settling these bottles.";
  const rpc=supabase.rpc.bind(supabase) as unknown as (name:string,args:Record<string,unknown>)=>Promise<{error:{code:string}|null;data:unknown}>;
  const {data,error}=await rpc("record_linked_bottle_settlement",{p_business_id:businessId,p_customer_id:customerId,
    p_sale_id:saleId,p_pickup_id:pickupId,p_bottles:bottles,p_reason:reason});
  if (error?.code==="40001") return "The sale or balance changed. Refresh before trying again.";
  if (error?.code==="22023") return "This sale may already be settled. Refresh and check the account.";
  if (error || !data) return "Couldn’t confirm the settlement. Check the same entry before trying again.";
  revalidatePath(`/businesses/${businessId}/customers/${customerId}/pay`);
  revalidatePath(`/businesses/${businessId}/customers/${customerId}/returns/receive`);
  return "Settlement saved. No return or stock was added.";
}
