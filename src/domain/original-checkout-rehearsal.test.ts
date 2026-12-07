import assert from "node:assert/strict";
import { test } from "node:test";
import { canRehearseOriginalCheckout,canWriteOriginalCheckoutRehearsal } from "./original-checkout-rehearsal.ts";

test("only the explicitly selected disposable loopback rehearsal can mount",()=>{
  const flag="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",loopback="http://127.0.0.1:54321";
  assert.equal(canRehearseOriginalCheckout("1",flag,loopback),true);
  assert.equal(canRehearseOriginalCheckout(undefined,flag,loopback),false);
  assert.equal(canRehearseOriginalCheckout("1",undefined,loopback),false);
  assert.equal(canRehearseOriginalCheckout("1",flag,"https://project.supabase.co"),false);
  assert.equal(canRehearseOriginalCheckout("1",flag,"http://127.0.0.1:54321@outside.test"),false);
  assert.equal(canRehearseOriginalCheckout(["1"],flag,loopback),false);
});

test("writing requires loopback, a second explicit CI switch and the synthetic depot",()=>{
  const flag="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",url="http://127.0.0.1:54321";
  const safe="I_VERIFY_SYNTHETIC_WRITES_ONLY",depot="a7300000-0000-4000-9000-000000000001";
  assert.equal(canWriteOriginalCheckoutRehearsal(flag,url,"true",safe,depot),true);
  assert.equal(canWriteOriginalCheckoutRehearsal(flag,url,"true",undefined,depot),false);
  assert.equal(canWriteOriginalCheckoutRehearsal(flag,url,undefined,safe,depot),false);
  assert.equal(canWriteOriginalCheckoutRehearsal(flag,"https://example.supabase.co","true",safe,depot),false);
  assert.equal(canWriteOriginalCheckoutRehearsal(flag,url,"true",safe,"a7300000-0000-4000-9000-000000000002"),false);
});

test("a real phone write stays limited to the private Codespace, sandbox and brief window",()=>{
 const env={
   CODESPACES:"true",CODESPACE_NAME:"depotflow-phone-example",
   GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:"app.github.dev",
   NEXT_PUBLIC_SITE_URL:"https://depotflow-phone-example-3167.app.github.dev",
   DEPOTFLOW_PRIVATE_PHONE_REHEARSAL:"I_VERIFY_PRIVATE_SYNTHETIC_PHONE_ONLY",
   DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS:String(Date.now()+30*60*1000),
 };
 const flag="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",url="http://127.0.0.1:54321";
 const intent="I_VERIFY_SYNTHETIC_WRITES_ONLY",id="a7300000-0000-4000-9000-000000000001";
 const allowed=(e=env,endpoint=url,depot=id)=>canWriteOriginalCheckoutRehearsal(flag,endpoint,undefined,intent,depot,e);
 assert.equal(allowed(),true);
 assert.equal(allowed({...env,DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS:"1000"}),false);
 assert.equal(allowed({...env,DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS:String(Date.now()+60*60*1000)}),false);
 assert.equal(allowed({...env,CODESPACES:"false"}),false);
 assert.equal(allowed({...env,NEXT_PUBLIC_SITE_URL:"https://other-3167.app.github.dev"}),false);
 assert.equal(allowed(env,"https://real-depot.supabase.co"),false);
 assert.equal(allowed(env,url,"a7300000-0000-4000-9000-000000000002"),false);
});
