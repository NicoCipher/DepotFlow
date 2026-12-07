import test from "node:test";
import assert from "node:assert/strict";
import {sealCompleteReturnOnSale} from "./complete-return-checkout-bridge.ts";
const [sold,incoming,crate,another]=[1,2,3,4].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
const base={productId:sold,quantity:{crates:1,fraction:0,bottles:0},cratesTaken:1,returnedCrates:0,returnedBottles:0};
const other={...base,productId:another};
const option={version:1,owedProductId:sold,offeredCatalogueId:incoming,crateTypeId:crate,incomingPockets:20,outgoingPockets:12,
 compatibleBottleIds:[incoming],incomingStockKeys:["Radler", "catalogue-bottle:"+incoming]};
const observed={version:1,owedProductId:sold,offeredCatalogueId:incoming,crateTypeId:crate,bottles:Array<string>(20).fill(incoming)};
const separate={crates:[],bottles:[]};
test("freezes a full crate on one line; another line remains available for ordinary returns or a deposit",()=>{
 const input=[other,base]; const result=sealCompleteReturnOnSale(input,separate,option,observed);
 assert.equal(result[0],other);
 assert.equal(result[1].returnedCrates,1);
 assert.equal(result[1].returnedBottles,12);
 assert.deepEqual(result[1].completeReturnSet,observed);
 assert.notEqual(result[1].completeReturnSet?.bottles,observed.bottles);
 assert.equal(base.returnedBottles,0);
});
test("blocks stale review, wrong crate, partial or incompatible bottles",()=>{
 for(const bad of [{...observed,version:2},{...observed,crateTypeId:another},
  {...observed,bottles:observed.bottles.slice(1)},{...observed,bottles:[another,...observed.bottles.slice(1)]}])
  assert.throws(()=>sealCompleteReturnOnSale([base],separate,option,bad));
});
test("cannot consume empty stock counted in the ordinary flow or reuse a settled line",()=>{
 for(const past of [{...separate,crates:[{crateTypeId:crate,quantity:1}]},
   {...separate,bottles:[{bottleType:"Radler",quantity:3}]},
   {...separate,bottles:[{bottleType:"catalogue-bottle:"+incoming,quantity:20}]}])
  assert.throws(()=>sealCompleteReturnOnSale([base],past,option,observed),/only once/);
 assert.throws(()=>sealCompleteReturnOnSale([{...base,returnedCrates:1}],separate,option,observed),/already/);
 assert.throws(()=>sealCompleteReturnOnSale([base,base],separate,option,observed));
});
