import test from "node:test";
import assert from "node:assert/strict";
import { issuedCheckoutMissingStatus, knownDepotCheckoutRejection } from "./depot-checkout-failure.ts";

const denied="Only the verified active legacy owner may change shop records";
test("recognizes the exact crate write refusal without exposing internal copy",()=>{
  const issue=knownDepotCheckoutRejection("42501",denied,true);
  assert.equal(issue?.reason,"crate_balance_write_blocked");
  assert.match(issue?.message??"", /crate balance/);
  assert.doesNotMatch(issue?.message??"",/legacy|permission|42501/);
  assert.equal(knownDepotCheckoutRejection("42501",denied,false),undefined);
  assert.equal(knownDepotCheckoutRejection("42501","unexpected denial",true),undefined);
});
test("recognizes only known stale crate stock and balance messages",()=>{
  assert.equal(knownDepotCheckoutRejection("40001","Customer crate balance changed.",true)?.reason,"crate_balance_changed");
  assert.equal(knownDepotCheckoutRejection("40001","unexpected",true),undefined);
  assert.equal(knownDepotCheckoutRejection("PGRST000",undefined,true),undefined);
});
test("a missing receipt can be checked and closed but is not a confirmed non-save",()=>{
  assert.equal(issuedCheckoutMissingStatus({status:"unknown"}),"unknown");
  assert.equal(issuedCheckoutMissingStatus({status:"closed"}),"closed");
  assert.equal(issuedCheckoutMissingStatus(null),undefined);
  assert.equal(issuedCheckoutMissingStatus({status:"saved"}),undefined);
  assert.equal(issuedCheckoutMissingStatus({status:"unknown",saleId:"unexpected"}),undefined);
});

test("known mixed previous balance conflict is explained without treating other failures as safe",()=>{
  const stale="Previous balance changed. Review this sale again.";
  assert.equal(knownDepotCheckoutRejection("PT409",stale,false,true)?.reason,"previous_balance_changed");
  assert.equal(knownDepotCheckoutRejection("PT409",stale,false),undefined);
  assert.equal(knownDepotCheckoutRejection("40001",stale,false,true),undefined);
  assert.equal(knownDepotCheckoutRejection("PT409","Unknown conflict",false,true),undefined);
});
