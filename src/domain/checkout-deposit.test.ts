import {test} from "node:test";
import assert from "node:assert/strict";
import {checkoutDeposit,readCheckoutDepositRates,readSavedDeposit} from "./checkout-deposit.ts";
import type {EmptiesMatchResult} from "./sale-empties.ts";

const crate="a7300000-0000-4000-9000-000000000031";
const raw={revision:4,bottleAmount:100,packagingChanged:false,crates:[
  {crateTypeId:crate,pockets:20,completeAmount:4500,crateOnlyAmount:1000},
]};
const missing:EmptiesMatchResult={decisions:[],swaps:[],unmatchedCrates:{},unmatchedBottles:{},hasShortage:true,lines:[
  {productId:"demo",crateTypeId:crate,bottleType:"Demo",cratesOut:1,bottlesOut:20,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:20},
]};

test("payable deposit uses the exact depot revision and only required shortages",()=>{
  const rates=readCheckoutDepositRates(raw);
  assert.deepEqual(checkoutDeposit(true,missing,rates),{state:"ready",amount:4500,revision:4});
  assert.deepEqual(checkoutDeposit(false,missing,rates),{state:"none"});
  assert.deepEqual(checkoutDeposit(true,{...missing,hasShortage:false},rates),{state:"none"});
});
test("missing, duplicate, stale packaging and zero rates fail closed",()=>{
  for(const value of [null,{...raw,revision:0},{...raw,packagingChanged:true},{...raw,crates:[...raw.crates,...raw.crates]}]) {
    assert.equal(readCheckoutDepositRates(value),null);
    assert.deepEqual(checkoutDeposit(true,missing,readCheckoutDepositRates(value)),{state:"blocked"});
  }
  assert.deepEqual(checkoutDeposit(true,missing,readCheckoutDepositRates({...raw,crates:[]})),{state:"blocked"});
  assert.equal(readSavedDeposit({amount:0,method:"cash"}),null);
});
