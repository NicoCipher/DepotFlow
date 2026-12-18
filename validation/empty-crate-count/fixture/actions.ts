"use server";
import {createClient} from "@/lib/supabase/server";
import {isUuid} from "@/domain/ids";
import {fixtureDepot,fixtureCrate,rehearsalEnabled} from "./fixture-scope";
import {checkSignedCountReceipt} from "../signed-count-recovery.ts";

export async function readFixtureCount(ownerId:string,requestId:string) {
  if(!rehearsalEnabled()) return {status:"unavailable"};
  const client=await createClient();
  const read=client.rpc.bind(client) as unknown as (
    name:"owner_read_empty_crate_count_receipt",args:{p_business_id:string;p_request_id:string},
  )=>Promise<{data:unknown;error:unknown}>;
  return checkSignedCountReceipt({businessId:fixtureDepot,ownerId,requestId},{
    userId:async()=>{const a=await client.auth.getUser();return a.error?null:a.data.user?.id??null;},
    readOwnerReceipt:async (businessId,id)=>{
      const x=await read("owner_read_empty_crate_count_receipt",{p_business_id:businessId,p_request_id:id});
      return x.error?{status:"unavailable"}:x.data;
    },
  });
}

export async function submitFixtureCount(ownerId:string,requestId:string,businessDate:string) {
  if(!rehearsalEnabled()||!isUuid(ownerId)||!isUuid(requestId)||!/^\d{4}-\d{2}-\d{2}$/.test(businessDate))
    return {status:"unavailable"};
  const client=await createClient();
  const signed=await client.auth.getUser();
  if(signed.error||signed.data.user?.id!==ownerId) return {status:"sign_in"};
  const post=client.rpc.bind(client) as unknown as (name:"owner_count_empty_crates_from_screen",args:{
    p_business_id:string;p_request_id:string;p_crate_type_id:string;
    p_quantity:number;p_expected_quantity:number;p_business_date:string;
  })=>Promise<{error:unknown}>;
  const x=await post("owner_count_empty_crates_from_screen",{
    p_business_id:fixtureDepot,p_request_id:requestId,p_crate_type_id:fixtureCrate,
    p_quantity:3,p_expected_quantity:0,p_business_date:businessDate,
  });
  return x.error?{status:"unknown"}:{status:"submitted"};
}
