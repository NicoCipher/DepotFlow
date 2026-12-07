import assert from "node:assert/strict";
import { test } from "node:test";
import { planCrossSizeReturnSets } from "./cross-size-return-sets.ts";
type Input=Parameters<typeof planCrossSizeReturnSets>[0];
const id=(i:number)=>"a7300000-0000-4000-9000-"+String(i).padStart(12,"0");
const depot=id(1),radler=id(2),goldberg=id(3),twenty=id(4),twelve=id(5),guinness=id(6),guinness24=id(7);
const offer={returnedProductId:radler,owedProductId:goldberg,crateTypeId:twenty,quantity:1,
  bottlesPerSet:[{bottleType:"radler",quantity:20}]};
function scenario():Input {
  return {businessId:depot,expectedPolicyRevision:1,
    policy:{businessId:depot,revision:1,
      packaging:[{productId:radler,crateTypeId:twenty,pockets:20,bottleTypes:["radler"]},
        {productId:goldberg,crateTypeId:twelve,pockets:12,bottleTypes:["goldberg","life","33"]},
        {productId:guinness,crateTypeId:guinness24,pockets:24,bottleTypes:["guinness-small"]}],
      completeExchanges:[{returnedProductId:radler,owedProductId:goldberg},{returnedProductId:goldberg,owedProductId:radler}]},
    owed:[{productId:goldberg,crates:1,bottles:12}],
    available:{crates:{[twenty]:1},bottles:{radler:20}},
    sets:[offer]};
}
test("full approved 20-to-12 receives the exact real containers, settling only 12 bottles",()=>{
  assert.deepEqual(planCrossSizeReturnSets(scenario()),{ok:true,allocations:[{
    returnedProductId:radler,owedProductId:goldberg,crates:1,
    received:{crateTypeId:twenty,bottles:[{bottleType:"radler",quantity:20}]},settledBottles:12,
  }]});
});
test("reverse needs its own rule, and a verified mixed compatible set still counts",()=>{
  const x=scenario();
  const reverse={...x,owed:[{productId:radler,crates:1,bottles:20}],
    available:{crates:{[twelve]:1},bottles:{goldberg:6,life:6}},
    sets:[{returnedProductId:goldberg,owedProductId:radler,crateTypeId:twelve,quantity:1,
      bottlesPerSet:[{bottleType:"goldberg",quantity:6},{bottleType:"life",quantity:6}]}]};
  const plan=planCrossSizeReturnSets(reverse);
  assert.equal(plan.ok,true);
  if(plan.ok) assert.equal(plan.allocations[0].settledBottles,20);
  assert.deepEqual(planCrossSizeReturnSets({...reverse,policy:{...x.policy,completeExchanges:x.policy.completeExchanges.slice(0,1)}}),{ok:false,reason:"not_allowed"});
});
test("19 bottles, an unrelated bottle, or a bare crate never become a full set",()=>{
  const x=scenario();
  for(const bottlesPerSet of [
    [{bottleType:"radler",quantity:19}],
    [{bottleType:"radler",quantity:19},{bottleType:"goldberg",quantity:1}],
    [],
  ]) assert.deepEqual(planCrossSizeReturnSets({...x,sets:[{...offer,bottlesPerSet}]}),{ok:false,reason:"invalid_set"});
  assert.deepEqual(planCrossSizeReturnSets({...x,sets:[]}),{ok:true,allocations:[]});
});
test("a bottle that fits an unapproved or different brewery crate earns no credit",()=>{
  const x=scenario();
  assert.deepEqual(planCrossSizeReturnSets({...x,
    sets:[{returnedProductId:guinness,owedProductId:goldberg,crateTypeId:guinness24,quantity:1,
      bottlesPerSet:[{bottleType:"guinness-small",quantity:24}]}],
    available:{crates:{[guinness24]:1},bottles:{"guinness-small":24}}}), {ok:false,reason:"not_allowed"});
});
test("missing pieces after exact allocation and double-use are rejected together, nothing is partially committed",()=>{
  const x=scenario();
  assert.deepEqual(planCrossSizeReturnSets({...x,available:{crates:{[twenty]:1},bottles:{radler:19}}}),{ok:false,reason:"insufficient"});
  assert.deepEqual(planCrossSizeReturnSets({...x,sets:[offer,offer],owed:[{productId:goldberg,crates:2,bottles:24}]}),{ok:false,reason:"insufficient"});
  assert.deepEqual(x.available,{crates:{[twenty]:1},bottles:{radler:20}});
});
test("an old rule version or another depot’s projection cannot settle anything",()=>{
  const x=scenario();
  assert.deepEqual(planCrossSizeReturnSets({...x,expectedPolicyRevision:2}),{ok:false,reason:"policy_changed"});
  assert.deepEqual(planCrossSizeReturnSets({...x,businessId:id(99)}),{ok:false,reason:"policy_changed"});
});
