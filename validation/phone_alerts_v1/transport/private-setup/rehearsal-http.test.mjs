import assert from "node:assert/strict";
import test from "node:test";
import { setupResponse } from "./rehearsal-http.mjs";

const host="private-setup-a123-3167.app.github.dev";
const runtime={origin:"https://"+host, apiOrigin:"http://127.0.0.1:54321", deploymentSha:"a".repeat(40)};
const testEmail="android-10000000-0000-4000-8000-000000000001@example.test";
const ownerId="10000000-0000-4000-8000-000000000001", depotId="10000000-0000-4000-8000-000000000002";
const preview="/_depotflow/phone-alerts/preview";
const fullPin=()=>({...runtime,sourceSha:runtime.deploymentSha,ownerId,depotId,
  purpose:"depotflow-android-setup-only",issuedAt:Date.now()-1,expiresAt:Date.now()+20_000});
const pin=fullPin();
let signIns=0;
const createSession=()=>({
  commitCookies:()=>[],
  client:{
    auth:{
      signInWithPassword:async(form)=>{signIns++;assert.equal(form.email,testEmail);return {data:{}};},
      getUser:async()=>({data:{user:{id:ownerId}}}),
    },
    rpc:async()=>({data:[{business_id:depotId,business_status:"active",member_kind:"owner"}]}),
  },
});
const run=(req,rest={})=>setupResponse({runtime,testEmail,createSession,verifyLease:async()=>true,
  loadPin:async()=>pin,req:{host,method:"GET",requestTarget:preview,...req},...rest});
const form={requestTarget:"/sign-in",method:"POST",origin:runtime.origin,
  contentType:"application/x-www-form-urlencoded",
  body:new URLSearchParams({email:testEmail,password:"synthetic-only-password!"}).toString()};

test("renders signed test-only view without a push opt-in or script",async()=>{
  const result=await run();
  assert.equal(result.status,200);
  assert.match(result.body,/Test depot/);
  assert.doesNotMatch(result.body,/serviceWorker|pushManager|Enable phone alerts|requestPermission/i);
  assert.equal(result.headers["cache-control"],"private, no-store");
  assert.equal(result.headers["referrer-policy"],"same-origin");
});
test("signed login uses fixed redirect and never echoes password",async()=>{
  const result=await run(form);
  assert.equal(result.status,303);
  assert.equal(result.headers.location,preview);
  assert.equal(result.body,"");
});
test("reject wrong account, duplicate or oversized form without calling Auth",async()=>{
  const before=signIns;
  for (const body of [form.body+"&email=other@example.test",form.body+"&password=again",
    form.body.replace("example.test","gmail.com"),"a".repeat(2049),null]) {
      assert.equal((await run({...form,body})).status,403);
  }
  assert.equal((await run({...form,origin:"https://other.example.test"})).status,404);
  assert.equal((await run({...form,origin:"null"})).status,404);
  assert.equal(signIns,before);
});
test("closed outer lease, wrong host, or changed pin never exposes a session",async()=>{
  assert.equal((await run({}, {verifyLease:async()=>false})).status,404);
  assert.equal((await run({host:"other-3167.app.github.dev"})).status,404);
  for (const fake of [{...pin,ownerId:depotId},{...pin,depotId:ownerId},null]) {
    const result=await run(form,{loadPin:async()=>fake});
    assert.equal(result.status,404);
    assert.equal(result.headers["set-cookie"],undefined);
  }
});
test("worker, subscription, and direct Auth paths are not served",async()=>{
  for(const requestTarget of ["/_depotflow/phone-alerts/worker-v1.js","/auth/v1/token","/subscribe","/stock"]) {
    assert.equal((await run({requestTarget})).status,404);
  }
});
