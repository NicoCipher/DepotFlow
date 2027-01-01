import assert from "node:assert/strict";
import test from "node:test";
import {customerReturnFailure} from "./customer-return-intake.ts";

test("both terminal and legacy conflicts tell the seller to review instead of retry",()=>{
  for(const code of ["PT409","40001"]) {
    assert.deepEqual(customerReturnFailure({code,message:"The crate balance changed"}),{
      ok:false,retry:false,message:"The balance changed. Reload the customer before recording.",
    });
    for(const piece of ["bottles","crates"]) {
      assert.deepEqual(customerReturnFailure({code,message:`Check the original deposit receipt for these ${piece}`}),{
        ok:false,retry:false,message:"These empties are tied to a refundable deposit. Use that sale’s deposit receipt.",
      });
    }
  }
});
test("invalid input still needs review and uncertain writes require same-request recovery",()=>{
  assert.equal(customerReturnFailure({code:"22023"}).retry,false);
  for(const code of ["","42501","57014","40P01"]) assert.deepEqual(customerReturnFailure({code}),{
    ok:false,retry:true,message:"Return not confirmed. Check the same return before entering it again.",
  });
});
