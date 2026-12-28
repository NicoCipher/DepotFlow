import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewSharedDepotCheckout, requestSharedDepotReview, previewSharedDepotBalance, requestSharedDepotBalance } from "./shared-depot-review.ts";
import type { SaleCatalog } from "./sale-builder.ts";

const id=(suffix:number)=>"a7300000-0000-4000-9000-"+String(suffix).padStart(12,"0");
const scope={businessId:id(1),sessionOwnerId:id(2)};
const customerId=id(3);
const catalogue:SaleCatalog={products:[],customers:[{id:customerId,name:"Test customer",phone:"",empties_deposit_required:true}],
  crateTypes:[],swapRules:[],bottleDepositPrice:null,crateDepositPrices:[]};
function fixture() {
  const reads:string[]=[];
  return {reads, deps:{
    memberships:async()=>[{business_id:scope.businessId,member_kind:"owner",business_status:"active"}],
    readiness:async(b:string)=>{reads.push("gate:"+b);return true;},
    catalogue:async(b:string)=>{reads.push("catalogue:"+b);return {catalog:catalogue,depositRates:null};},
    balance:async(b:string,c:string)=>{reads.push("balance:"+b+":"+c);return 1900 as number|null;},
  }};
}

test("stale owner or another depot is denied before reading prices and balances",async()=>{
  const f=fixture();
  assert.equal((await reviewSharedDepotCheckout(id(9),scope,customerId,f.deps)).status,403);
  assert.equal((await reviewSharedDepotCheckout(id(2),{...scope,businessId:id(9)},customerId,f.deps)).status,403);
  assert.deepEqual(f.reads,[]);
});
test("a paused depot cannot fetch checkout prices or a previous balance",async()=>{
  const f=fixture();
  const result=await reviewSharedDepotCheckout(id(2),scope,customerId,{...f.deps,readiness:async()=>false});
  assert.equal(result.status,503);
  assert.deepEqual(f.reads,[]);
});
test("an unrelated customer never reaches the previous-balance reader",async()=>{
  const f=fixture();
  const result=await reviewSharedDepotCheckout(id(2),scope,id(8),f.deps);
  assert.equal(result.status,400);
  assert.deepEqual(f.reads,["gate:"+id(1),"catalogue:"+id(1)]);
});
test("a review returns only the selected depot's snapshot and the requested recorded balance",async()=>{
  const f=fixture();
  const result=await reviewSharedDepotCheckout(id(2),scope,customerId,f.deps);
  assert.equal(result.status,200);
  if(result.status!==200) return;
  assert.equal(result.data.businessId,id(1));
  assert.deepEqual(result.data.previousBalance,{state:"recorded",amount:1900});
  assert.deepEqual(f.reads,["gate:"+id(1),"catalogue:"+id(1),"balance:"+id(1)+":"+id(3)]);
});
test("zero is not presented as a verified opening and a broken read is not zero",async()=>{
  const f=fixture();
  const zero=await reviewSharedDepotCheckout(id(2),scope,customerId,{...f.deps,balance:async()=>0});
  assert.equal(zero.status,200);
  if(zero.status===200) assert.deepEqual(zero.data.previousBalance,{state:"zero_or_unrecorded"});
  const failure=await reviewSharedDepotCheckout(id(2),scope,customerId,{...f.deps,balance:async()=>null});
  assert.deepEqual(failure.data,{error:"Could not check the recorded previous balance.",code:"debt_unavailable"});
});
test("catalogue refresh does not read any customer balance",async()=>{
  const f=fixture();
  const result=await reviewSharedDepotCheckout(id(2),scope,null,f.deps);
  assert.equal(result.status,200);
  if(result.status===200) assert.equal(result.data.previousBalance,null);
  assert.deepEqual(f.reads,["gate:"+id(1),"catalogue:"+id(1)]);
});
test("the client requests the selected depot only and rejects a late response for a different scope",async()=>{
  const payload={...scope,customerId,catalog:catalogue,depositRates:null,previousBalance:{state:"recorded",amount:1900}};
  const signal=new AbortController().signal;
  let called=0;
  const fetcher:typeof fetch=async(url,options)=>{
    called++;
    assert.equal(url,`/api/businesses/${id(1)}/checkout/review`);
    assert.equal(options?.signal,signal);
    assert.equal(options?.cache,"no-store");
    assert.deepEqual(JSON.parse(String(options?.body)),{sessionOwnerId:id(2),customerId});
    return Response.json(payload);
  };
  assert.deepEqual(await requestSharedDepotReview(scope,customerId,signal,fetcher),payload);
  assert.equal(called,1);
  for(const bad of [{businessId:id(9)},{sessionOwnerId:id(9)},{customerId:id(9)},{previousBalance:{state:"recorded",amount:0}}]) {
    await assert.rejects(requestSharedDepotReview(scope,customerId,undefined,async()=>Response.json({...payload,...bad})),/does not match/);
  }
});

test("payment preview reads the single authorized balance without a catalogue",async()=>{
  const f=fixture();
  const result=await previewSharedDepotBalance(id(2),scope,customerId,f.deps);
  assert.deepEqual(result,{status:200,data:{...scope,customerId,amount:1900}});
  assert.deepEqual(f.reads,["gate:"+id(1),"balance:"+id(1)+":"+id(3)]);
  assert.equal(JSON.stringify(result.data).includes("catalog"),false);
});

test("payment preview denies mismatched sessions, depots, or a paused checkout before reading the balance",async()=>{
  const f=fixture();
  assert.equal((await previewSharedDepotBalance(id(9),scope,customerId,f.deps)).status,403);
  assert.equal((await previewSharedDepotBalance(id(2),{...scope,businessId:id(9)},customerId,f.deps)).status,403);
  assert.equal((await previewSharedDepotBalance(id(2),scope,"not-an-id",f.deps)).status,400);
  assert.equal((await previewSharedDepotBalance(id(2),scope,customerId,{...f.deps,readiness:async()=>false})).status,503);
  assert.deepEqual(f.reads,[]);
  const blocked=await previewSharedDepotBalance(id(2),scope,customerId,{...f.deps,balance:async()=>null});
  assert.deepEqual(blocked.data,{error:"Could not check the recorded previous balance.",code:"debt_unavailable"});
});

test("payment preview preserves abort and error statuses and rejects a mismatched or corrupt response",async()=>{
  const signal=new AbortController().signal;
  const row={...scope,customerId,amount:1900};
  const response=await requestSharedDepotBalance(scope,customerId,signal,async(url,options)=>{
    assert.equal(url,`/api/businesses/${id(1)}/checkout/review`);
    assert.equal(options?.signal,signal);
    assert.equal(options?.cache,"no-store");
    assert.deepEqual(JSON.parse(String(options?.body)),{sessionOwnerId:id(2),customerId,mode:"balance"});
    return Response.json(row);
  });
  assert.deepEqual(await response.json(),{amount:1900});
  for (const bad of [{businessId:id(9)},{sessionOwnerId:id(9)},{customerId:id(9)},{amount:-1},{amount:null}])
    await assert.rejects(requestSharedDepotBalance(scope,customerId,undefined,async()=>Response.json({...row,...bad})),/does not match/);
  const expired=await requestSharedDepotBalance(scope,customerId,undefined,async()=>Response.json({error:"Sign in again"},{status:401}));
  assert.equal(expired.status,401);
});
