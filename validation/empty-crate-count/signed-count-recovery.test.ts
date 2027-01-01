import assert from "node:assert/strict";
import {test} from "node:test";
import {checkSignedCountReceipt} from "./signed-count-recovery.ts";
const u=(n:number)=>`89c00000-0000-4000-9000-${String(n).padStart(12,"0")}`;
const req={businessId:u(21),ownerId:u(1),requestId:u(101)};
test("expired and switched sessions do not call the receipt RPC",async()=>{
 for(const id of [null,u(2)]){
  const result=await checkSignedCountReceipt(req,{userId:async()=>id,readOwnerReceipt:async()=>assert.fail("Must not read")});
  assert.deepEqual(result,{status:"sign_in"});
 }
});
test("validated signed request can only read the originally requested depot and ID",async()=>{
 const data={status:"unknown"};
 assert.equal(await checkSignedCountReceipt(req,{userId:async()=>u(1),readOwnerReceipt:async (depot,request)=>{
  assert.equal(depot,req.businessId);assert.equal(request,req.requestId);return data;
 }}),data);
});
test("bad IDs and failed receipts return no data and cannot succeed",async()=>{
 const access={userId:async()=>u(1),readOwnerReceipt:async()=>{throw Error("offline");}};
 assert.deepEqual(await checkSignedCountReceipt({...req,requestId:"bad"},access),{status:"unavailable"});
 assert.deepEqual(await checkSignedCountReceipt(req,access),{status:"unavailable"});
});
