import assert from "node:assert/strict";
import test from "node:test";
import {planChosenReturn} from "./customer-return-choice.ts";
const empty = {full:{},bare:{},loose:{}};
const three = {...empty,full:{NB:"3"}};
test("unrecorded five-crate debt: exactly three physical sets, without a debt or money mutation",()=>{
  assert.deepEqual(planChosenReturn({kind:"stock_only",counts:three}),{
    kind:"stock_only",intake:{complete:[{brewery:"NB",quantity:3}],bare:[],loose:[],credits:[]},
  });
});
test("stock-only refuses unsupported leftover movements even with valid complete sets",()=>{
  for(const counts of [{...three,bare:{crate:"1"}},{...three,loose:{Trophy:"2"}}]) {
    assert.throws(()=>planChosenReturn({kind:"stock_only",counts}),/isn’t verified/);
  }
});
test("recorded debt needs a verified snapshot and a matching return",()=>{
  for(const snapshot of [null,[],[{bottleType:"Trophy",quantity:0,brewery:"IB" as const}]]) {
    assert.throws(()=>planChosenReturn({kind:"recorded_debt",counts:three,snapshot,matchedInSets:{}}),/No recorded/);
  }
  const snapshot=[{bottleType:"Trophy",quantity:5,brewery:"IB" as const}];
  assert.throws(()=>planChosenReturn({kind:"recorded_debt",counts:three,snapshot,matchedInSets:{}}),/Nothing matches/);
  assert.deepEqual(planChosenReturn({kind:"recorded_debt",counts:{...empty,full:{IB:"1"}},snapshot,matchedInSets:{Trophy:"3"}}),{
    kind:"recorded_debt",intake:{complete:[{brewery:"IB",quantity:1}],bare:[],loose:[],credits:[
      {bottleType:"Trophy",quantity:3,expectedOwed:5,fromFullSets:3,brewery:"IB"},
    ]},
  });
});
test("deposit must use the receipt flow rather than a general intake plan",()=>{
  assert.deepEqual(planChosenReturn({kind:"deposit"}),{kind:"use_deposit_receipt"});
});
