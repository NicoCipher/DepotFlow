import assert from "node:assert/strict";
import test from "node:test";
import { planPackingPhysicalCrateCount as plan, readPackingCountRecovery as recover } from "./packing-physical-crate-count.ts";

const initial={
 businessId:"a7300000-0000-4000-9000-000000000001",crateTypeId:"a7300000-0000-4000-9000-000000000031",
 ordinary:2,packing:1,ordinaryRevision:"7",packingRevision:"3",
};

test("one physical total excludes reserved packing crates from the ordinary write",()=>{
 assert.deepEqual(plan(initial,initial,3),{status:"ready",expectedOrdinary:2,nextOrdinary:2,totalPhysical:3});
 assert.deepEqual(plan(initial,initial,5),{status:"ready",expectedOrdinary:2,nextOrdinary:4,totalPhysical:5});
 assert.deepEqual(plan(initial,initial,1),{status:"ready",expectedOrdinary:2,nextOrdinary:0,totalPhysical:1});
 assert.deepEqual(plan(initial,initial,0),{status:"review_packing"});
});

test("same quantities with changed revisions, or another physical type/depot, do not apply",()=>{
 for(const delta of [
  {ordinaryRevision:"8"},{packingRevision:"4"},{packing:2},
  {businessId:"a7300000-0000-4000-9000-000000000002"},
  {crateTypeId:"a7300000-0000-4000-9000-000000000032"},
 ]) assert.deepEqual(plan(initial,{...initial,...delta},3),{status:"stale"});
 for(const total of [-1,0.5,2_147_483_648,Infinity]) assert.deepEqual(plan(initial,initial,total),{status:"invalid"});
});

test("a physical count is still the ordinary count with no packing stock",()=>{
 const empty={...initial,packing:0,packingRevision:"0"};
 assert.deepEqual(plan(empty,empty,3),{status:"ready",expectedOrdinary:2,nextOrdinary:3,totalPhysical:3});
});

test("recovery proves exactly the original dated reviewed physical count",()=>{
 const requestId="a7300000-0000-4000-9000-000000000041";
 const businessDate="2026-12-13";
 const pending={...initial,requestId,businessDate,totalPhysical:4};
 const response={status:"recorded",businessId:pending.businessId,crateTypeId:pending.crateTypeId,
  requestId,businessDate,previous:2,quantity:3,totalPhysical:4,reservedPacking:1};
 assert.deepEqual(recover(response,pending),{kind:"recorded",ordinary:3,totalPhysical:4,reservedPacking:1,businessDate});
 assert.deepEqual(recover({status:"unresolved"},pending),{kind:"unresolved"});
 for(const patch of [
  {status:"closed"},{reservedPacking:undefined},{totalPhysical:undefined},{businessDate:"2026-12-14"},
  {reservedPacking:0},{totalPhysical:5},{previous:4},{quantity:4},
  {requestId:"a7300000-0000-4000-9000-000000000042"},
  {businessId:"a7300000-0000-4000-9000-000000000002"},
 ]) assert.deepEqual(recover({...response,...patch},pending),{kind:"invalid"});
 assert.deepEqual(recover(response,{...pending,businessDate:"2026-02-31"}),{kind:"invalid"});
});
