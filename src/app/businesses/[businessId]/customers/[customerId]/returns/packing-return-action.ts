"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/domain/ids";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { createClient } from "@/lib/supabase/server";

type Scope={businessId:string;customerId:string;saleId:string;crateTypeId:string;actorId:string};
type Result={status:"recorded";refundDue:number;stillOwed:number}|{status:"unconfirmed"};

export async function recordDisposablePackingReturn(
  scope:Scope, requestId:string, outstanding:number,
):Promise<Result> {
  const ids=[scope?.businessId,scope?.customerId,scope?.saleId,scope?.crateTypeId,scope?.actorId,requestId];
  if (ids.some(id=>typeof id!=="string"||!isUuid(id))||!Number.isSafeInteger(outstanding)||outstanding<1||
    !canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
      process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,scope.businessId))
    return {status:"unconfirmed"};
  const supabase=await createClient();
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||user?.id!==scope.actorId) return {status:"unconfirmed"};
  const {data,error}=await (supabase as SupabaseClient).rpc("disposable_record_packing_return",{
    p_business:scope.businessId,p_customer:scope.customerId,p_sale:scope.saleId,p_type:scope.crateTypeId,
    p_request:requestId,p_qty:1,p_reviewed:outstanding,
  });
  if(error||!data||data.requestId!==requestId||data.saleId!==scope.saleId||
    data.crateTypeId!==scope.crateTypeId||data.returned!==1||data.stillOwed!==outstanding-1||
    !Number.isSafeInteger(data.refundDue)||data.refundDue<0) return {status:"unconfirmed"};
  return {status:"recorded",refundDue:data.refundDue,stillOwed:data.stillOwed};
}
