import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedCheckoutRecovery,sharedCheckoutCollectTotal } from "./shared-depot-recovery.ts";

const saleId="a7300000-0000-4000-9000-000000000051";
test("a saved checkout recovers the original ID without treating it as a fresh financial result",()=>{
  assert.deepEqual(sharedCheckoutRecovery({kind:"saved",saleId}),{recovered:{saleId}});
});
test("unknown, unavailable and malformed saved results keep the exact existing request locked",()=>{
  for(const outcome of [{kind:"unknown"},{kind:"unavailable"},{kind:"saved",saleId:"bad"}] as const) {
    const mapped=sharedCheckoutRecovery(outcome);
    assert.equal("code" in mapped?mapped.code:undefined,"save_uncertain");
  }
});
test("only a confirmed missing lookup offers an explicit close, without unlocking",()=>{
  const result = sharedCheckoutRecovery({kind:"unknown"});
  assert.equal("canCloseMissingRequest" in result && result.canCloseMissingRequest,true);
  assert.equal("canCloseMissingRequest" in sharedCheckoutRecovery({kind:"unavailable"}),false);
  assert.equal("canCloseMissingRequest" in sharedCheckoutRecovery({kind:"saved",saleId:"bad"}),false);
});
test("only a database-fenced checkout permits the original screen to rotate its request",()=>{
  assert.deepEqual(sharedCheckoutRecovery({kind:"closed"}),{error:"This sale was not saved. The original request is closed and cannot save later.",code:"sale_not_saved"});
});
test("collection includes confirmed refundable deposits without rewriting drink or debt amounts",()=>{
  assert.equal(sharedCheckoutCollectTotal(7500,1000,6000),14500);
  assert.equal(sharedCheckoutCollectTotal(7500,1000,0),8500);
  assert.equal(sharedCheckoutCollectTotal(6000,0,0),6000);
  assert.equal(sharedCheckoutCollectTotal(0,0,6000),6000);
  assert.equal(sharedCheckoutCollectTotal(1,0,NaN),null);
  assert.equal(sharedCheckoutCollectTotal(2147483647,1,0),null);
});
