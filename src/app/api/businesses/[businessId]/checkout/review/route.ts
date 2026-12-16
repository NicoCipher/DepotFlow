import { NextResponse,type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { depotSalesReadiness } from "@/lib/businesses/sales-availability";
import { loadDepotCheckoutCatalogue } from "@/lib/businesses/checkout-catalogue";
import { parseLimitedJson,RequestBodyTooLarge } from "@/domain/limited-json";
import { previewSharedDepotBalance,reviewSharedDepotCheckout } from "@/domain/shared-depot-review";
import { saleReviewMissingUserResponse } from "@/domain/sale-errors";
import { isUuid } from "@/domain/ids";

export const dynamic="force-dynamic";
function respond(data:object,status:number) {
  return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store, max-age=0","Vary":"Cookie"}});
}
export async function POST(req:NextRequest,{params}:{params:Promise<{businessId:string}>}) {
  const {businessId}=await params;
  if(!isUuid(businessId)) return respond({error:"Choose a depot.",code:"access_denied"},403);
  try {
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(!user||error) {
      const f=saleReviewMissingUserResponse(error);
      return respond({error:f.error,code:f.code},f.status);
    }
    if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
      return respond({error:"Expected JSON request.",code:"customer_invalid"},415);
    let body:unknown;
    try { body=await parseLimitedJson(req.body,1024); }
    catch(cause) {
      return respond({error:"Check the selected account and customer.",code:"customer_invalid"},cause instanceof RequestBodyTooLarge?413:400);
    }
    if(!body||typeof body!=="object"||Array.isArray(body)||
      !("sessionOwnerId" in body)||typeof body.sessionOwnerId!=="string"||!isUuid(body.sessionOwnerId)||
      !("customerId" in body)||(body.customerId!==null&&(typeof body.customerId!=="string"||!isUuid(body.customerId))))
      return respond({error:"Check the selected account and customer.",code:"customer_invalid"},400);
    const mode="mode" in body?body.mode:"review";
    if(mode!=="review"&&(mode!=="balance"||body.customerId===null))
      return respond({error:"Choose a current customer.",code:"customer_invalid"},400);
    const scope={businessId,sessionOwnerId:body.sessionOwnerId};
    const deps={
      memberships:async()=>{
        const {data,error}=await supabase.rpc("list_my_businesses_for_setup");
        return error?null:data;
      },
      readiness:async (depot:string)=>await depotSalesReadiness(supabase,depot)==="ready",
      catalogue:async (depot:string)=>{
        const latest=await loadDepotCheckoutCatalogue(supabase,depot);
        return latest.kind==="ready"?{catalog:latest.catalog,depositRates:latest.depositRates}:null;
      },
      balance:async(depot:string,customer:string)=>{
        const {data,error}=await supabase.rpc("owner_checkout_previous_balance",{
          p_business_id:depot,p_customer_id:customer,
        });
        return error?null:data;
      },
    };
    const result=mode==="balance"&&body.customerId!==null
      ? await previewSharedDepotBalance(user.id,scope,body.customerId,deps)
      : await reviewSharedDepotCheckout(user.id,scope,body.customerId,deps);
    return respond(result.data,result.status);
  } catch {
    return respond({error:"Could not check this depot’s checkout. Try again.",code:"network_error"},503);
  }
}
