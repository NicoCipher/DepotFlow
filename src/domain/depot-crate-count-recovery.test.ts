import assert from "node:assert/strict";
import test from "node:test";
import { depotCrateCountStorageKey, readPendingDepotCrateCount, readDepotCrateCountRecovery,
  type PendingDepotCrateCount } from "./depot-crate-count-recovery.ts";
const uid=(tail:string)=>"89b00000-0000-4000-9000-0000000000"+tail;
const scope={depotId:uid("21"),ownerId:uid("01")};
const pending:PendingDepotCrateCount={...scope,version:1,requestId:uid("91"),
  crateTypeId:uid("31"),expectedQuantity:5,quantity:0,businessDate:"2026-12-13"};
const receipt={status:"recorded",businessId:scope.depotId,requestId:pending.requestId,
  crateTypeId:pending.crateTypeId,previous:5,quantity:0,businessDate:pending.businessDate};

test("same-owner reload restores the exact pending reference, including a count of zero",()=>{
  assert.deepEqual(readPendingDepotCrateCount(JSON.stringify(pending),scope),{kind:"pending",count:pending});
  assert.deepEqual(readPendingDepotCrateCount(null,scope),{kind:"empty"});
  assert.notEqual(depotCrateCountStorageKey(scope),depotCrateCountStorageKey({...scope,ownerId:uid("02")}));
  assert.notEqual(depotCrateCountStorageKey(scope),depotCrateCountStorageKey({...scope,depotId:uid("22")}));
  assert.equal(depotCrateCountStorageKey({...scope,ownerId:"wrong"}),null);
});
test("corrupt storage, cross-owner, invalid date and invalid counts cannot become a new draft",()=>{
  for(const v of ["", "null", "not-json", JSON.stringify({...pending,ownerId:uid("02")}),
    JSON.stringify({...pending,depotId:uid("22")}),JSON.stringify({...pending,businessDate:"2026-02-29"}),
    JSON.stringify({...pending,quantity:-1}),JSON.stringify({...pending,expectedQuantity:1.5}),
    JSON.stringify({...pending,quantity:2147483648})])
    assert.deepEqual(readPendingDepotCrateCount(v,scope),{kind:"invalid"});
});
test("a response only clears a pending marker when every original field matches",()=>{
  assert.deepEqual(readDepotCrateCountRecovery(receipt,pending),{kind:"recorded",count:pending});
  for(const mismatch of [{businessId:uid("22")},{requestId:uid("92")},{crateTypeId:uid("32")},
    {previous:0},{quantity:"0"},{quantity:1},{businessDate:"2026-12-12"}])
    assert.deepEqual(readDepotCrateCountRecovery({...receipt,...mismatch},pending),{kind:"invalid"});
});
test("unknown, malformed and missing responses never mean a definitive non-save",()=>{
  assert.deepEqual(readDepotCrateCountRecovery({status:"unresolved"},pending),{kind:"unresolved"});
  for(const result of [null,{status:"not_saved"},{status:"recorded"},{status:"recorded",quantity:0}])
    assert.deepEqual(readDepotCrateCountRecovery(result,pending),{kind:"invalid"});
});
