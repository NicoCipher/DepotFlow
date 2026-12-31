import {test} from "node:test";
import assert from "node:assert/strict";
import {checkoutDeposit,combinedCarryReviewMatches,readCheckoutDepositRates,readSavedDeposit} from "./checkout-deposit.ts";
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
    assert.deepEqual(checkoutDeposit(true,missing,readCheckoutDepositRates(value)),{state:"blocked",reason:"unavailable"});
  }
  assert.deepEqual(checkoutDeposit(true,missing,readCheckoutDepositRates({...raw,crates:[]})),{state:"blocked",reason:"crate-not-set",crateTypeId:crate,productId:"demo"});
  assert.equal(readSavedDeposit({amount:0,method:"cash"}),null);
});

test("a changed crate only blocks a shortage that uses that crate",()=>{
  const stale="a7300000-0000-4000-9000-000000000032";
  const rates=readCheckoutDepositRates({...raw,packagingChanged:true,staleCrateIds:[stale]});
  const old={...missing.lines[0],productId:"other",crateTypeId:stale};
  assert.deepEqual(checkoutDeposit(true,missing,rates),{state:"ready",amount:4500,revision:4});
  for(const lines of [[old],[...missing.lines,old]]) {
    assert.deepEqual(checkoutDeposit(true,{...missing,lines},rates),{state:"blocked",reason:"crate-changed",productId:"other",crateTypeId:stale});
  }
  assert.deepEqual(checkoutDeposit(true,{...missing,lines:[{...old,cratesOut:0,cratesOwed:0}]},rates),{state:"ready",amount:2000,revision:4});
  assert.equal(readCheckoutDepositRates({...raw,staleCrateIds:[crate],packagingChanged:true}),null);
});
test("missing bottle-only price is identified separately from the crate",()=>{
  const line={...missing.lines[0],cratesOut:0,cratesOwed:0};
  const rates=readCheckoutDepositRates({...raw,bottleAmount:null});
  assert.deepEqual(checkoutDeposit(true,{...missing,lines:[line]},rates),{state:"blocked",reason:"price-not-set",kind:"loose-bottle",productId:"demo"});
});

test("checked custom receipt preserves the immutable agreement and rejects a malformed one",()=>{
 const agreement={pricing:"custom",refundPolicy:"per-piece",customAmount:12500} as const;
 const rates=readCheckoutDepositRates(raw);
 assert.deepEqual(checkoutDeposit(true,missing,rates,agreement),{state:"ready",amount:12500,revision:4,agreement});
 assert.deepEqual(readSavedDeposit({amount:12500,method:"cash",agreement}),{amount:12500,method:"cash",agreement});
 assert.equal(readSavedDeposit({amount:12500,method:"cash",agreement:{...agreement,customAmount:0}}),null);
 assert.equal(readSavedDeposit({amount:12500,method:"cash",agreement:{...agreement,customAmount:5000}}),null);
});


test("carry deposit Review accepts only the fresh matching combined quote",()=>{
 const rates=readCheckoutDepositRates(raw)!;
 const agreement={pricing:"fixed",refundPolicy:"per-piece"} as const;
 const carry=[{crateTypeId:crate,pocketCount:20,family:"NB",quantity:1,observedAvailable:3}];
 const previous=checkoutDeposit(true,missing,rates,agreement,carry);
 assert.equal(previous.state,"ready");
 const input={enabled:true,requiredBefore:true,requiredAfter:true,previous,empties:missing,rates,carry,agreement};
 assert.equal(combinedCarryReviewMatches(input),true);
 assert.equal(combinedCarryReviewMatches({...input,requiredBefore:false,requiredAfter:false}),true);
 for(const altered of [
   {...input,enabled:false}, {...input,requiredAfter:false}, {...input,agreement:undefined},
   {...input,carry:[]}, {...input,rates:null}, {...input,rates:{...rates,revision:5}},
   {...input,rates:{...rates,terms:{...rates.terms,bottleAmount:200}}},
   {...input,carry:[{...carry[0],quantity:2}]},
 ]) assert.equal(combinedCarryReviewMatches(altered),false);
});
