import assert from "node:assert/strict";
import { test } from "node:test";
import { canRehearseOriginalCheckout } from "./original-checkout-rehearsal.ts";

test("only the explicitly selected disposable loopback rehearsal can mount",()=>{
  const flag="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",loopback="http://127.0.0.1:54321";
  assert.equal(canRehearseOriginalCheckout("1",flag,loopback),true);
  assert.equal(canRehearseOriginalCheckout(undefined,flag,loopback),false);
  assert.equal(canRehearseOriginalCheckout("1",undefined,loopback),false);
  assert.equal(canRehearseOriginalCheckout("1",flag,"https://project.supabase.co"),false);
  assert.equal(canRehearseOriginalCheckout("1",flag,"http://127.0.0.1:54321@outside.test"),false);
  assert.equal(canRehearseOriginalCheckout(["1"],flag,loopback),false);
});
