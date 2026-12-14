import assert from "node:assert/strict";
import { test } from "node:test";
import { canRehearsePackingChoice,canRehearseOriginalCheckout,canWriteOriginalCheckoutRehearsal } from "./original-checkout-rehearsal.ts";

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

test("packing preview is only available on explicitly selected synthetic checkout",()=>{
  assert.equal(canRehearsePackingChoice("1",true,false),true);
  assert.equal(canRehearsePackingChoice("1",false,false),false);
  assert.equal(canRehearsePackingChoice("1",true,true),false);
  assert.equal(canRehearsePackingChoice(undefined,true,false),false);
  assert.equal(canRehearsePackingChoice(["1"],true,false),false);
});
