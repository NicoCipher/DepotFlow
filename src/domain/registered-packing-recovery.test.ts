import assert from "node:assert/strict";
import { test } from "node:test";
import { registeredPackingRecovery } from "./registered-packing-recovery.ts";

const customerId="a7300000-0000-4000-9000-000000000001";
const saleId="a7300000-0000-4000-9000-000000000002";
const crateTypeId="a7300000-0000-4000-9000-000000000003";
const selected=[{crateTypeId,quantity:1}];
const reviewed={customerId,selected};
const paid={...reviewed,deposit:{amount:1000,method:"transfer" as const,revision:3}};

test("registered recovery accepts only exact saved carry-crate evidence",()=>{
  const response={status:"saved",saleId,packing:[{...selected[0],depositTotal:0}]};
  assert.deepEqual(registeredPackingRecovery(response,reviewed,false),{recovered:{saleId}});
  assert.deepEqual(registeredPackingRecovery(response,reviewed,true),{recovered:{saleId}});
  for (const candidate of [
    null, {...response,packing:null}, {...response,saleId:""} ,
    {...response,packing:[{...selected[0],quantity:2,depositTotal:0}],canClose:true},
    {...response,packing:[{...selected[0],depositTotal:1000}]},
  ]) {
    const result=registeredPackingRecovery(candidate,reviewed,false);
    assert.equal("recovered" in result,false);
    assert.equal("canCloseMissingRequest" in result,false);
  }
});

test("a paid receipt requires the same amount, revision and method",()=>{
  const response={status:"saved",saleId,packing:[{...selected[0],depositTotal:1000}],
    packingDeposit:{amount:1000,termsRevision:3,method:"transfer"}};
  assert.deepEqual(registeredPackingRecovery(response,paid,false),{recovered:{saleId}});
  for (const change of [{amount:999},{termsRevision:2},{method:"cash"}])
    assert.equal("recovered" in registeredPackingRecovery({...response,packingDeposit:{...response.packingDeposit,...change}},paid,false),false);
});

test("only affirmative missing evidence offers close and a close must be terminal",()=>{
  for (const canClose of [false,null,undefined,1,"true"])
    assert.equal("canCloseMissingRequest" in registeredPackingRecovery({status:"unknown",canClose},reviewed,false),false);
  assert.equal("canCloseMissingRequest" in registeredPackingRecovery({status:"unknown",canClose:true},reviewed,false),true);
  assert.equal("canCloseMissingRequest" in registeredPackingRecovery({status:"unknown",canClose:true},reviewed,true),false);
  assert.equal("code" in registeredPackingRecovery({status:"closed"},reviewed,true),true);
  assert.match(JSON.stringify(registeredPackingRecovery({status:"closed"},reviewed,true)),/sale_not_saved/);
});


test("combined recovery needs each deposit's exact method, amount and revision", () => {
 const ordinaryDeposit={amount:300,method:"pos" as const,revision:5};
 const both={...paid,ordinaryDeposit};
 const saved={status:"saved",saleId,packing:[{crateTypeId,quantity:1,depositTotal:1000}],
  packingDeposit:{amount:1000,method:"transfer",termsRevision:3},
  deposit:{amount:300,method:"pos",termsRevision:5}};
 assert.deepEqual(registeredPackingRecovery(saved,both,false),{recovered:{saleId}});
 for(const deposit of [undefined,null,{amount:299,method:"pos",termsRevision:5},
   {amount:300,method:"transfer",termsRevision:5},{amount:300,method:"pos",termsRevision:3},
   {amount:300,method:"pos"}]){
  assert.equal("recovered" in registeredPackingRecovery({...saved,deposit},both,false),false);
 }
 assert.equal("recovered" in registeredPackingRecovery(saved,paid,false),false);
});

test("no-fee packing recovery verifies distinct drink payment legs from the locked sale",()=>{
  const expected=[{method:"cash" as const,amount:50},{method:"transfer" as const,amount:60}];
  const saved={status:"saved",saleId,packing:[{...selected[0],depositTotal:0}]};
  assert.deepEqual(registeredPackingRecovery({...saved,tenders:[...expected].reverse()},reviewed,false,expected),{recovered:{saleId}});
  for(const tenders of [undefined,null,[],[{method:"cash",amount:60},{method:"transfer",amount:50}],
    [{method:"cash",amount:50},{method:"pos",amount:60}],[expected[0],expected[0]]]){
    assert.equal("recovered" in registeredPackingRecovery({...saved,tenders},reviewed,false,expected),false);
  }
  assert.equal("recovered" in registeredPackingRecovery({...saved,tenders:expected},reviewed,false),false);
});
