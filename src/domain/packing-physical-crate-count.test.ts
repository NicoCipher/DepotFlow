import assert from "node:assert/strict";
import test from "node:test";
import { planPackingPhysicalCrateCount as plan, readPackingCountRecovery as recover, readPendingPackingCount, reservePackingCount, acknowledgePackingCount, resolveReviewedPackingCount, submitReviewedPackingCount } from "./packing-physical-crate-count.ts";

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

test("combined pending state shares the old slot and rejects another owner",()=>{
 const ownerId="a7300000-0000-4000-8000-000000000003";
 const requestId="a7300000-0000-4000-9000-000000000041";
 const scope={depotId:initial.businessId,ownerId};
 const row={...initial,version:2,ownerId,requestId,totalPhysical:3,businessDate:"2026-12-13"};
 const read=(data:unknown)=>readPendingPackingCount(JSON.stringify(data),scope);
 assert.deepEqual(read(row),{kind:"packing",pending:row});
 assert.deepEqual(readPendingPackingCount(null,scope),{kind:"empty"});
 assert.deepEqual(read({version:1,ownerId,depotId:initial.businessId}),{kind:"ordinary"});
 for(const delta of [
  {packingRevision:"9223372036854775808"},{ordinaryRevision:7},{totalPhysical:0},
  {businessDate:"2026-02-31"},{version:3},{ownerId:requestId},{businessId:requestId},{requestId:null},
 ]) assert.deepEqual(read({...row,...delta}),{kind:"invalid"});
 assert.deepEqual(readPendingPackingCount("{",scope),{kind:"invalid"});
});

test("one held marker survives reload, missing receipts, and old format overlap",async()=>{
 const ownerId="a7300000-0000-4000-8000-000000000003";
 const requestId="a7300000-0000-4000-9000-000000000041";
 const scope={depotId:initial.businessId,ownerId};
 const key=`depotflow:depot-crate-count:v1:${scope.depotId}:${ownerId}`;
 const row={...initial,version:2 as const,ownerId,requestId,totalPhysical:4,businessDate:"2026-12-13"};
 const state=new Map<string,string>();
 const storage={
  getItem:(k:string)=>state.get(k)??null,
  setItem:(k:string,v:string)=>{state.set(k,v);},
  removeItem:(k:string)=>{state.delete(k);},
 };
 const locks={request:async(k:string,_options:unknown,callback:()=>void)=>{
  assert.equal(k,key);callback();
 }} as Pick<LockManager,"request">;
 const ordinary=JSON.stringify({version:1,depotId:scope.depotId,ownerId});
 storage.setItem(key,ordinary);
 assert.deepEqual(await reservePackingCount(storage,locks,scope,row),{kind:"held"});
 assert.equal(storage.getItem(key),ordinary);
 storage.removeItem(key);
 assert.equal((await reservePackingCount(storage,undefined,scope,row)).kind,"blocked");
 assert.deepEqual(await reservePackingCount(storage,locks,scope,row),{kind:"reserved",pending:row});
 assert.deepEqual(await reservePackingCount(storage,locks,scope,row),{kind:"held"});
 assert.equal(await acknowledgePackingCount(storage,locks,scope,row,{status:"unresolved"}),false);
 assert.equal(await acknowledgePackingCount(storage,locks,scope,row,{status:"closed",requestId:ownerId,businessId:scope.depotId}),false);
 assert.equal(readPendingPackingCount(storage.getItem(key),scope).kind,"packing");
 assert.equal(await acknowledgePackingCount(storage,locks,scope,row,{
  status:"recorded",businessId:scope.depotId,requestId,crateTypeId:row.crateTypeId,
  previous:2,quantity:3,totalPhysical:4,reservedPacking:1,businessDate:row.businessDate,
 }),true);
 assert.equal(storage.getItem(key),null);
});

function transportFixture() {
 const ownerId="a7300000-0000-4000-8000-000000000003";
 const requestId="a7300000-0000-4000-9000-000000000041";
 const scope={depotId:initial.businessId,ownerId};
 const key=`depotflow:depot-crate-count:v1:${scope.depotId}:${ownerId}`;
 const row={...initial,version:2 as const,ownerId,requestId,totalPhysical:4,businessDate:"2026-12-13"};
 const state=new Map<string,string>();
 const storage={
  getItem:(k:string)=>state.get(k)??null,
  setItem:(k:string,v:string)=>{state.set(k,v);},
  removeItem:(k:string)=>{state.delete(k);},
 };
 const locks={request:async(k:string,_options:unknown,callback:()=>void)=>{
  assert.equal(k,key); callback();
 }} as Pick<LockManager,"request">;
 const recorded={status:"recorded",businessId:scope.depotId,requestId,crateTypeId:row.crateTypeId,
  previous:2,quantity:3,totalPhysical:4,reservedPacking:1,businessDate:row.businessDate};
 const closed={status:"closed",businessId:scope.depotId,requestId};
 return {scope,key,row,storage,locks,recorded,closed};
}

test("only a fresh reviewed packing reservation dispatches one write with exact revisions as strings",async()=>{
 const {scope,key,row,storage,locks,recorded}=transportFixture();
 const events:string[]=[];
 const actions={write:async(args:unknown)=>{
  events.push("write"); assert.ok(storage.getItem(key));
  assert.deepEqual(args,{p_depot:scope.depotId,p_request:row.requestId,p_type:row.crateTypeId,
   p_date:row.businessDate,p_total:4,p_ordinary:2,p_ordinary_revision:"7",p_packing:1,p_packing_revision:"3"});
  return {status:"recorded"};
 },lookup:async(args:unknown)=>{
  events.push("lookup"); assert.deepEqual(args,{p_depot:scope.depotId,p_request:row.requestId});
  return recorded;
 }};
 assert.deepEqual(await submitReviewedPackingCount(storage,locks,scope,row,actions),{kind:"recorded",receipt:recorded});
 assert.deepEqual(await submitReviewedPackingCount(storage,locks,scope,row,actions),{kind:"held"});
 assert.deepEqual(events,["write","lookup"]);
 assert.ok(storage.getItem(key));
});

test("lost write and malformed receipt never trigger a retry or release the count",async()=>{
 const {scope,key,row,storage,locks,recorded}=transportFixture();
 let writes=0,lookups=0;
 const actions={write:async()=>{ writes++; throw new Error("lost"); },
  lookup:async()=>{lookups++;return recorded;}};
 assert.deepEqual(await submitReviewedPackingCount(storage,locks,scope,row,actions),{kind:"awaiting_receipt"});
 assert.deepEqual(await submitReviewedPackingCount(storage,locks,scope,row,actions),{kind:"held"});
 assert.equal(writes,1); assert.equal(lookups,0);
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"check",async()=>({...recorded,reservedPacking:undefined})),
  {kind:"awaiting_receipt"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"check",actions.lookup),
  {kind:"recorded",receipt:recorded});
 assert.ok(storage.getItem(key)); assert.equal(lookups,1);
});

test("explicit close can confirm save won or close won; checks never claim cancellation",async()=>{
 const {scope,key,row,storage,locks,recorded,closed}=transportFixture();
 await reservePackingCount(storage,locks,scope,row);
 const unexpected=async()=>{assert.fail("must not send a request");};
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,{...row,totalPhysical:5},"close",unexpected),{kind:"blocked"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,{...scope,ownerId:row.requestId},row,"close",unexpected),{kind:"blocked"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"close",async()=>{throw new Error("lost");}),{kind:"awaiting_receipt"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"check",async()=>closed),{kind:"awaiting_receipt"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"close",async()=>({...closed,requestId:row.ownerId})),{kind:"awaiting_receipt"});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"close",async()=>recorded),{kind:"recorded",receipt:recorded});
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"close",async()=>closed),{kind:"closed",receipt:closed});
 assert.ok(storage.getItem(key));
 assert.equal(await acknowledgePackingCount(storage,locks,scope,row,closed),true);
 assert.deepEqual(await resolveReviewedPackingCount(storage,locks,scope,row,"close",unexpected),{kind:"blocked"});
});
