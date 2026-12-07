import {test} from "node:test";
import assert from "node:assert/strict";
import {checkoutDeposit,depositPriceAttention,readCheckoutDepositRates,readSavedDeposit} from "./checkout-deposit.ts";
import type {EmptiesMatchResult} from "./sale-empties.ts";
import type { SaleProduct } from "./sale-builder.ts";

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

const pricedDrink: SaleProduct = {
  id:"demo", name:"Demo drink", size:null, image_url:null, bottles_per_crate:20, full_crate_price:8500,
  half_crate_price:null, quarter_crate_price:null, bottle_price:450, available:40, crate_type_id:crate,
  crate_type:{name:"Demo crate",is_legacy:false,pocket_count:20,empty_family:"demo"},
  bottles_returnable:true,bottle_type:"Demo bottle",
};

test("checkout warns about missing or unavailable prices without blocking complete returns", () => {
  const noPrices=readCheckoutDepositRates({revision:0,bottleAmount:null,packagingChanged:false,crates:[],staleCrateIds:[]});
  assert.equal(depositPriceAttention([pricedDrink],noPrices),"missing");
  assert.equal(depositPriceAttention([pricedDrink],null),"unavailable");
  assert.deepEqual(checkoutDeposit(true,{...missing,hasShortage:false},noPrices),{state:"none"});
  assert.equal(depositPriceAttention([pricedDrink],readCheckoutDepositRates(raw)),null);
});

test("the advisory ignores out-of-stock drinks and rates for unrelated crates", () => {
  const other="a7300000-0000-4000-9000-000000000032";
  assert.equal(depositPriceAttention([{...pricedDrink,available:0}],null),null);
  assert.equal(depositPriceAttention([pricedDrink],readCheckoutDepositRates({...raw,crates:[{...raw.crates[0],crateTypeId:other}]})),"missing");
  assert.equal(depositPriceAttention([pricedDrink],readCheckoutDepositRates({...raw,crates:[{...raw.crates[0],crateOnlyAmount:null}]})),"missing");
  assert.equal(depositPriceAttention([{...pricedDrink,bottles_returnable:false,bottle_type:null}],readCheckoutDepositRates({
    ...raw,bottleAmount:null,crates:[{...raw.crates[0],completeAmount:null}],
  })),null);
});
