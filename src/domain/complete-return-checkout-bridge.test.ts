import test from "node:test";
import assert from "node:assert/strict";
import {matchCheckoutReturns,sealCompleteReturnOnSale} from "./complete-return-checkout-bridge.ts";
import {emptySaleDraft,type SaleCatalog,type SaleProduct} from "./sale-builder.ts";
const [sold,incoming,crate,another]=[1,2,3,4].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
const base={productId:sold,quantity:{crates:1,fraction:0 as const,bottles:0},cratesTaken:1,returnedCrates:0,returnedBottles:0};
const other={...base,productId:another};
const businessId="00000000-0000-4000-8000-000000000012";
const option={businessId,version:1,owedProductId:sold,offeredCatalogueId:incoming,crateTypeId:crate,incomingPockets:20,outgoingPockets:12,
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

const product=(id:string,crateId:string,bottleType:string):SaleProduct=>({
 id,name:bottleType,size:null,image_url:null,bottles_per_crate:12,
 full_crate_price:6000,half_crate_price:3000,quarter_crate_price:1500,bottle_price:500,available:24,
 crate_type_id:crateId,crate_type:{name:crateId,is_legacy:false,pocket_count:12,empty_family:"Rehearsal"},
 bottles_returnable:true,bottle_type:bottleType,
});
const catalog:SaleCatalog={
 products:[product(sold,sold,"Owed"),product(another,another,"Other")],
 crateTypes:[{id:sold,name:"Owed",is_legacy:false,pocket_count:12},
  {id:another,name:"Other",is_legacy:false,pocket_count:12},{id:crate,name:"Incoming",is_legacy:false,pocket_count:20}],
 customers:[],swapRules:[],bottleDepositPrice:null,crateDepositPrices:[],
};
const actualDraft={...emptySaleDraft,lines:[base,other],emptiesV2:{
 ...emptySaleDraft.emptiesV2,mode:"actual" as const,
}};
test("keeps shortages on other drinks and never adds the incoming bottles to ordinary stock",()=>{
 const result=matchCheckoutReturns(actualDraft,catalog,{businessId,option,observed});
 assert.deepEqual(result.actual,separate);
 assert.equal(result.match.hasShortage,true);
 assert.deepEqual(result.match.lines.map(x=>[x.productId,x.cratesOwed,x.bottlesOwed]),[[sold,0,0],[another,1,12]]);
 assert.deepEqual(result.completeReturnSet?.bottles,observed.bottles);
});
test("ordinary returns still settle a second line, including when it shares the same owed crate",()=>{
 const shared={...catalog,products:[catalog.products[0],product(another,sold,"Owed")]};
 const d={...actualDraft,emptiesV2:{...actualDraft.emptiesV2,returnedCrates:{[sold]:"1"},returnedBottles:{Owed:"12"}}};
 const result=matchCheckoutReturns(d,shared,{businessId,option,observed});
 assert.equal(result.match.hasShortage,false);
 assert.deepEqual(result.actual,{crates:[{crateTypeId:sold,quantity:1}],bottles:[{bottleType:"Owed",quantity:12}]});
});
test("swap-only sale still works and refuses excess physical returns",()=>{
 const d={...actualDraft,lines:[base]};
 const result=matchCheckoutReturns(d,catalog,{businessId,option,observed});
 assert.equal(result.match.hasShortage,false);
 assert.throws(()=>matchCheckoutReturns({...d,emptiesV2:{...d.emptiesV2,returnedCrates:{[crate]:"1"}}},catalog,{businessId,option,observed}),/only once/);
});

test("a swap must use the current depot and an unambiguous, active incoming crate",()=>{
 const checked={businessId,option,observed};
 assert.throws(()=>matchCheckoutReturns(actualDraft,catalog,{...checked,businessId:another}),/selected depot/);
 const incomingType=catalog.crateTypes[2];
 for(const crateTypes of [
   catalog.crateTypes.slice(0,2),
   [...catalog.crateTypes,incomingType],
   [...catalog.crateTypes.slice(0,2),{...incomingType,is_legacy:true}],
   [...catalog.crateTypes.slice(0,2),{...incomingType,pocket_count:24}],
 ]) assert.throws(()=>matchCheckoutReturns(actualDraft,{...catalog,crateTypes},checked),/returned crate has changed/);
 assert.throws(()=>matchCheckoutReturns({...actualDraft,lines:[base,other,other]},catalog,checked),/single return allocation/);
});

test("a swap never overwrites current checkout choices or the paused draft",()=>{
 const held=structuredClone(actualDraft);
 for(const change of [
   {emptiesV2:{...actualDraft.emptiesV2,nothingReturned:true as const}},
   {emptiesV2:{...actualDraft.emptiesV2,confirmedAllReturned:"prior"}},
   {issuedCrate:null},{bareCrates:null},{optionalDepositKey:"prior"},{oweEmptiesKey:"prior"},
 ]){
   const draft={...actualDraft,...change};
   const before=structuredClone(draft);
   assert.throws(()=>matchCheckoutReturns(draft,catalog,{businessId,option,observed}),/existing crate and deposit choices/);
   assert.deepEqual(draft,before);
 }
 assert.deepEqual(actualDraft,held);
});
