// Generates the synthetic Android rehearsal login, never a real depot user.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openSync, closeSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env=process.env;
const api="http://127.0.0.1:54321";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const depot="a7300000-0000-4000-9000-000000000001";
const fixtureOwner="a7300000-0000-4000-8000-000000000002";
const project="depotflow-paused-release-check";
assert.equal(env.CODESPACES,"true");
assert.match(env.CODESPACE_NAME??"",/^[a-z0-9-]+$/);
assert.equal(env.DEPOTFLOW_APPROVED_PRIVATE_CODESPACE,env.CODESPACE_NAME);
assert.equal(env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN,"app.github.dev");
assert.equal(env.NEXT_PUBLIC_SITE_URL,"https://"+env.CODESPACE_NAME+"-3167.app.github.dev");
assert.equal(env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
assert.equal(env.DEPOTFLOW_PRIVATE_PHONE_REHEARSAL,"I_VERIFY_PRIVATE_SYNTHETIC_PHONE_ONLY");
assert.equal(env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(env.ONLY_SYNTHETIC_DEPOT_ID,depot);
assert.equal(env.DB_URL,db);
assert.equal(env.NEXT_PUBLIC_SUPABASE_URL,api);
assert.match(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY??"",/^sb_publishable_/);
const deadline=Number(env.DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS);
assert.ok(Number.isSafeInteger(deadline) && deadline>Date.now() && deadline-Date.now()<=35*60*1000);
const [, , out, ...args]=process.argv;
assert.ok(args.length===0 && /^\/tmp\/depotflow-phone-[A-Za-z0-9]+\/login\.json$/.test(out??""));
const sh=(exe,args)=>execFileSync(exe,args,{encoding:"utf8",timeout:20_000}).trim();
const portList=()=>sh("gh",["codespace","ports","--codespace",env.CODESPACE_NAME]);
function assertPrivateAppOnly(){
  const ports=portList();
  assert.doesNotMatch(ports,/(^|\s)5432[0-9](\s|$)/m);
  assert.match(ports,/(^|\s)3167\s+private\s+/mi);
}
assertPrivateAppOnly();
for (const [service,port] of [["db",54322],["kong",54321]]) {
  const container="supabase_"+service+"_"+project;
  const published=sh("docker",["port",container]);
  assert.match(published,new RegExp(":"+port+"$","m"));
}
const sql=cmd=>sh("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1","-c",cmd]);
assert.equal(sql("select count(*) from private.full_checkout_pilot where singleton and not enabled and business_id='"+depot+"'"),"1");
assert.equal(sql("select count(*) from private.business_memberships where business_id='"+depot+"' and user_id='"+fixtureOwner+"' and status='active'"),"1");
assert.equal(sql("select count(*) from private.business_memberships where user_id='"+fixtureOwner+"' and business_id<>'"+depot+"'"),"0");
const enabled=sql("select enabled from private.business_auth_signup_gate where singleton");
assert.match(enabled,/^[tf]$/);
const secret=env.SECRET_KEY??env.SERVICE_ROLE_KEY;
assert.ok(secret,"Local GoTrue admin key not available");
const admin=createClient(api,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const email="android-"+randomUUID()+"@example.test";
const password=randomUUID()+"!aB1";
let loginId;
const fd=openSync(out,"wx",0o600);
try {
 sql("update private.business_auth_signup_gate set enabled=true where singleton");
 try{
  const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
  if(error) throw new Error("Synthetic GoTrue setup failed: "+error.code);
  loginId=data.user.id;
  assert.match(loginId,/^[0-9a-f-]{36}$/);
 }finally{sql("update private.business_auth_signup_gate set enabled="+(enabled==="t"?"true":"false")+" where singleton");}
 assert.equal(sql("with changed as (update private.business_memberships set user_id='"+loginId+"' where business_id='"+depot+"' and user_id='"+fixtureOwner+"' and status='active' returning 1) select count(*) from changed"),"1");
 sql("update private.business_selection_gate set enabled=true where singleton");
 const client=createClient(api,env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await client.auth.signInWithPassword({email,password});
 assert.ifError(auth.error);
 const own=await client.rpc("list_my_businesses_for_setup");
 assert.ifError(own.error);
 assert.deepEqual(own.data.map(row=>row.business_id),[depot]);
 assertPrivateAppOnly();
 assert.ok(Date.now()<deadline);
 writeFileSync(fd,JSON.stringify({email,password,depot,expiresAt:deadline})+"\n");
 console.log("PASS: synthetic phone owner is signed in to exactly one disposable depot; sales remain paused.");
}finally{closeSync(fd);}
