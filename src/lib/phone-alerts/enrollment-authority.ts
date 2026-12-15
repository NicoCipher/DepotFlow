import "server-only";
import { cookies, headers } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { supabaseConfig } from "@/lib/supabase/config";
import type { Database } from "@/types/database";
import { isUuid } from "@/domain/ids";
import { privatePhoneEnrollmentAdapter } from "./private-enrollment-adapter";

type Surface="home"|"worker"|"change";
export async function resolvePhoneEnrollment(surface:Surface,depotId?:string){
  const adapter=privatePhoneEnrollmentAdapter();
  if(!adapter||(depotId!==undefined&&!isUuid(depotId)))return null;
  try{
    const [request,jar]=await Promise.all([headers(),cookies()]);
    if(surface==="worker"&&(request.get("service-worker")!=="script"||request.get("sec-fetch-site")!=="same-origin"))return null;
    if(surface==="change"&&(request.get("sec-fetch-site")!=="same-origin"||!request.get("origin")))return null;
    const proof=jar.get("__Host-df-phone-device")?.value;
    if(!proof||!/^[A-Za-z0-9_-]{32,256}$/.test(proof))return null;
    // Verify fresh Auth without ever writing response cookies or using an
    // RSC cached session as authority for an enrollment mutation.
    const {supabase,user,authError}=surface==="change"?await (async()=>{
      const {url,key}=supabaseConfig();
      const supabase=createServerClient<Database>(url,key,{
        cookies:{getAll:()=>jar.getAll(),setAll:()=>{}},
      });
      const {data,error}=await supabase.auth.getUser();
      return {supabase,user:data.user,authError:error};
    })():await getDepotPageSession();
    if(authError||!user)return null;
    const scope=await adapter.resolve({ownerId:user.id,depotId,deviceProof:proof});
    if(!scope||scope.kind!=="private-phone-preview-v1"||scope.ownerId!==user.id||
      !isUuid(scope.depotId)||!isUuid(scope.deviceId)||(depotId&&scope.depotId!==depotId)||
      (scope.state!=="on"&&scope.state!=="off")||
      !Number.isSafeInteger(scope.revision)||scope.revision<1||
      !Number.isSafeInteger(scope.expiresAt)||scope.expiresAt<=Date.now()||
      scope.expiresAt-Date.now()>30*60_000||!/^B[A-Za-z0-9_-]{86}$/.test(scope.applicationServerKey))return null;
    const site=new URL(scope.origin);
    const disposableLoopback=process.env.GITHUB_ACTIONS==="true"&&
      process.env.RUNNER_ENVIRONMENT==="github-hosted"&&
      process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
      process.env.NEXT_PUBLIC_SUPABASE_URL==="http://127.0.0.1:54321"&&
      ((process.env.NODE_ENV==="development"&&scope.origin==="http://127.0.0.1:3000")||
       (scope.origin==="http://127.0.0.1:3167"&&
        process.env.DEPOTFLOW_PHONE_INGRESS_PROOF==="I_VERIFY_DISPOSABLE_3167_GATE"));
    if((site.protocol!=="https:"&&!disposableLoopback)||site.origin!==scope.origin||
      request.get("host")!==site.host||
      (surface==="change"&&request.get("origin")!==scope.origin))return null;
    const memberships=surface==="change"
      ?await supabase.rpc("list_my_businesses_for_setup")
      :await readDepotPageMemberships(supabase);
    if(memberships.error||!memberships.data?.some(row=>row.business_id===scope.depotId&&
      row.member_kind==="owner"&&row.business_status==="active"))return null;
    return {adapter,scope,proof};
  }catch{return null;}
}

/** Exact private origin + fresh signed owner before the ticket body is read.
 * Store-side pin/depot/ticket CAS is checked again after parsing. */
export async function resolvePrivateDeviceBinding(depotId:string){
  const adapter=privatePhoneEnrollmentAdapter();
  if(!adapter||!isUuid(depotId))return null;
  try{
    const [request,jar]=await Promise.all([headers(),cookies()]);
    if(request.get("sec-fetch-site")!=="same-origin"||!request.get("origin"))return null;
    const {url,key}=supabaseConfig();
    const supabase=createServerClient<Database>(url,key,{
      cookies:{getAll:()=>jar.getAll(),setAll:()=>{}},
    });
    const {data,error}=await supabase.auth.getUser();
    if(error||!data.user)return null;
    const scope=await adapter.resolveBinding({ownerId:data.user.id,depotId});
    if(!scope||scope.ownerId!==data.user.id||scope.depotId!==depotId||
      !Number.isSafeInteger(scope.pinRevision)||scope.pinRevision<1||
      !Number.isSafeInteger(scope.expiresAt)||scope.expiresAt<=Date.now()||
      scope.expiresAt-Date.now()>30*60_000)return null;
    const site=new URL(scope.origin);
    const disposableLoopback=process.env.GITHUB_ACTIONS==="true"&&
      process.env.RUNNER_ENVIRONMENT==="github-hosted"&&
      process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
      process.env.NEXT_PUBLIC_SUPABASE_URL==="http://127.0.0.1:54321"&&
      ((process.env.NODE_ENV==="development"&&scope.origin==="http://127.0.0.1:3000")||
       (scope.origin==="http://127.0.0.1:3167"&&
        process.env.DEPOTFLOW_PHONE_INGRESS_PROOF==="I_VERIFY_DISPOSABLE_3167_GATE"));
    // HTTPS hostname is only shape checking; independent private-port
    // evidence must already be attested by the operator store.
    if((!disposableLoopback&&(site.protocol!=="https:"||site.port||
      !/^[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(site.hostname)))||
      site.origin!==scope.origin||request.get("host")!==site.host||request.get("origin")!==site.origin)return null;
    const memberships=await supabase.rpc("list_my_businesses_for_setup");
    if(memberships.error||!memberships.data?.some(row=>row.business_id===depotId&&
      row.member_kind==="owner"&&row.business_status==="active"))return null;
    return {adapter,scope};
  }catch{return null;}
}
