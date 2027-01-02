import assert from "node:assert/strict";
import test from "node:test";
import {decodeRefundRecovery,readRefundRecovery,refundRecoveryKey,sameRefundCommand} from "./customer-refund-recovery.ts";

const actorId="a7300000-0000-4000-8000-000000000002";
const businessId="a7300000-0000-4000-9000-000000000001";
const customerId="a7300000-0000-4000-9000-000000000051";
const refundKey="a7300000-0000-4000-9000-000000000081";
const requestId="a7300000-0000-4000-9000-000000000082";
const scope={actorId,businessId,customerId};
const selection={refundKey,drink:"Test drink",amount:2500,returnedAt:"2027-01-01T19:00:00Z",crates:1,bottles:0};
const command={businessId,customerId,refundKey,requestId,amount:2500,method:"cash" as const,reference:""};
const saved={version:1 as const,actorId,selection,command};
test("exact pending refund restores even if it no longer appears in the due list",()=>{
  assert.deepEqual(decodeRefundRecovery(JSON.stringify(saved),scope),saved);
  assert.equal(refundRecoveryKey(scope),`depotflow:refund-payment:v1:${actorId}:${businessId}:${customerId}`);
});
test("bank transfer keeps the full original reference and request on recovery",()=>{
  const transfer={...saved,command:{...command,method:"transfer" as const,reference:"dfref-Test-01"}};
  assert.deepEqual(decodeRefundRecovery(JSON.stringify(transfer),scope),transfer);
});
test("same selected refund may not replace the original request or amount, method or reference",()=>{
  assert.equal(sameRefundCommand(command,{...command}),true);
  for(const change of [{requestId:refundKey},{amount:2501},{method:"transfer" as const},{reference:"different"},{customerId:actorId},{businessId:refundKey}])
    assert.equal(sameRefundCommand(command,{...command,...change}),false);
});
test("cannot restore a different actor, depot or customer",()=>{
  for(const changedScope of [{...scope,actorId:customerId},{...scope,businessId:customerId},{...scope,customerId:businessId}])
    assert.equal(readRefundRecovery(saved,changedScope),null);
});
test("malformed snapshot or nonmatching selection is held instead of sent",()=>{
  for(const bad of [null,[],{}, {...saved,version:2},{...saved,actorId:customerId},
    {...saved,selection:{...selection,refundKey:requestId}},
    {...saved,selection:{...selection,amount:500}},
    {...saved,selection:{...selection,returnedAt:"not a time"}},
    {...saved,command:{...command,requestId:"invalid"}},
    {...saved,command:{...command,amount:2147483648}},
    {...saved,command:{...command,amount:1.5}},
    {...saved,command:{...command,amount:0}},
    {...saved,command:{...command,reference:"not cash"}},
    {...saved,command:{...command,method:"transfer",reference:"X!"}}])
    assert.equal(readRefundRecovery(bad,scope),null);
  assert.equal(decodeRefundRecovery("{",scope),null);
});
