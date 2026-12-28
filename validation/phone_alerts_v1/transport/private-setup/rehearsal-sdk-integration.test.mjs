import assert from "node:assert/strict";
import test from "node:test";
import * as sdk from "@supabase/ssr";
import {setupResponse} from "./rehearsal-http.mjs";
import {createRehearsalSessionFactory} from "./rehearsal-supabase.mjs";

const host="synthetic-owner-3167.app.github.dev";
const runtime={origin:"https://"+host,apiOrigin:"http://127.0.0.1:54321",deploymentSha:"1".repeat(40)};
const ownerId="10000000-0000-4000-8000-000000000001", depotId="10000000-0000-4000-8000-000000000002";
const email="android-"+ownerId+"@example.test";
const rpc="/rest/v1/rpc/list_my_businesses_for_setup";
const preview="/_depotflow/phone-alerts/preview";
const password="synthetic-rehearsal-only";
// The local fixture responds to the real SDK's Auth and PostgREST calls. This
// token is not authenticated or usable outside it; no live service is called.
const token="fake-header.fake-payload.fake-signature";
const user={id:ownerId,aud:"authenticated",role:"authenticated",email,
  created_at:"2026-12-15T00:00:00Z",app_metadata:{},user_metadata:{}};
const json=(value,status=200)=>Response.json(value,{status});
const now=Date.now();
const pin={...runtime,sourceSha:runtime.deploymentSha,purpose:"depotflow-android-setup-only",
  issuedAt:now-1,expiresAt:now+60_000,ownerId,depotId};
const form={host,origin:runtime.origin,requestTarget:"/sign-in",method:"POST",
  contentType:"application/x-www-form-urlencoded",body:new URLSearchParams({email,password}).toString()};

test("the installed Supabase SDK can carry the signed fixture session across requests",async()=>{
  const seen=[];
  let member={business_id:depotId,business_status:"active",member_kind:"owner"};
  const createSession=createRehearsalSessionFactory({
    sdk,cookiePrefix:"__Host-df-preview-01234567890123456789",publishableKey:"sb_publishable_onlysynthetic",
    request: async (input,init)=>{
      const url=new URL(input);
      assert.equal(url.origin,runtime.apiOrigin);
      seen.push(url.pathname);
      const hdr=new Headers(init.headers);
      if(url.pathname==="/auth/v1/token"){
        const submitted=JSON.parse(init.body); assert.equal(submitted.email,email); assert.equal(submitted.password,password);
        return json({access_token:token,refresh_token:"fixture-refresh",user,expires_in:300,token_type:"bearer"});
      }
      const authorized=hdr.get("authorization")==="Bearer "+token;
      if(url.pathname==="/auth/v1/user")return authorized?json(user):json({message:"no session"},401);
      if(url.pathname===rpc)return authorized?json([member]):json({message:"no session"},401);
      assert.fail("unexpected SDK path");
    },
  });
  const run=(req)=>setupResponse({req,runtime,testEmail:email,createSession,verifyLease:async()=>true,loadPin:async()=>pin});
  const result=await run(form);
  assert.equal(result.status,303);
  assert.equal(result.headers.location,preview);
  const cookies = result.headers["set-cookie"];
  assert.ok(cookies?.length>0);
  assert.ok(cookies.every(line=>/Path=\/;/.test(line) && /HttpOnly/.test(line) && /Secure/.test(line) && /SameSite=Strict/.test(line)));
  const cookie=cookies.map(line=>line.split(";")[0]).join("; ");
  const request={host,requestTarget:preview,method:"GET"};
  const visitor=await run(request);
  assert.equal(visitor.status,404);
  assert.equal(visitor.headers["set-cookie"],undefined);
  assert.equal((await run({...request,cookie})).status,200);
  member={...member,member_kind:"staff"};
  assert.equal((await run({...request,cookie})).status,404);
  assert.ok(seen.includes("/auth/v1/user")&&seen.includes(rpc));
});
