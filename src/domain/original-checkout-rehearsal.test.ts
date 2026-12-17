import assert from "node:assert/strict";
import { test } from "node:test";
import { canRehearseOriginalCheckout,canWriteMixedOriginalCheckoutRehearsal,canWriteOriginalCheckoutRehearsal } from "./original-checkout-rehearsal.ts";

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

test("the mixed writer requires an independent opt-in and the existing disposable scope",()=>{
  const scope=["I_VERIFY_MIXED_SYNTHETIC_WRITES_ONLY","I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",
    "http://127.0.0.1:54321","true","I_VERIFY_SYNTHETIC_WRITES_ONLY",
    "a7300000-0000-4000-9000-000000000001"] as const;
  assert.equal(canWriteMixedOriginalCheckoutRehearsal(...scope),true);
  for(const i of [0,1,2,3,4,5]){
    const changed:[unknown,unknown,unknown,unknown,unknown,unknown]=[...scope];
    changed[i]=undefined;
    assert.equal(canWriteMixedOriginalCheckoutRehearsal(...changed),false);
  }
  const [selection,flag,,ci,write,depot]=scope;
  assert.equal(canWriteMixedOriginalCheckoutRehearsal(selection,flag,"https://hosted.supabase.co",ci,write,depot),false);
});
