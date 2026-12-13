"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/domain/ids";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { createClient } from "@/lib/supabase/server";

type Scope={businessId:string;customerId:string;saleId:string;returnId:string;actorId:string};

export async function recordDisposablePackingRefund(scope:Scope,requestId:string,
  amount:number,method:"cash"|"transfer",reference:string,
):Promise<"recorded"|"unconfirmed"> {
  const ids=[scope?.businessId,scope?.customerId,scope?.saleId,scope?.returnId,scope?.actorId,requestId];
  if (ids.some(id=>typeof id!=="string"||!isUuid(id))||!Number.isSafeInteger(amount)||amount<1||
    typeof reference!=="string"||!canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
      process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,scope.businessId))
    return "unconfirmed";
  const ref=reference.trim().toUpperCase();
  if ((method!=="cash"&&method!=="transfer")||(method==="cash"&&ref)||
    (method==="transfer"&&!/^[A-Z0-9][A-Z0-9._/-]{2,79}$/.test(ref))) return "unconfirmed";
  const supabase=await createClient();
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||user?.id!==scope.actorId) return "unconfirmed";
  const client=supabase as SupabaseClient;
  const preview=await client.rpc("disposable_preview_packing_refunds",{
    p_business:scope.businessId,p_customer:scope.customerId,p_sale:scope.saleId,
  });
  if(preview.error||!Array.isArray(preview.data)||
    !preview.data.some(row=>row?.returnId===scope.returnId&&row.amount===amount)) return "unconfirmed";
  const {data,error}=await client.rpc("disposable_record_packing_refund",{
    p_business:scope.businessId,p_customer:scope.customerId,p_return:scope.returnId,p_request:requestId,
    p_amount:amount,p_method:method,p_ref:ref||null,
  });
  return !error&&data?.state==="owner_recorded"&&data.returnId===scope.returnId&&
    data.payoutId===requestId&&data.amount===amount&&data.method===method ? "recorded" : "unconfirmed";
}
