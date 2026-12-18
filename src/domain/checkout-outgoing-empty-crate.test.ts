import assert from "node:assert/strict";
import { test } from "node:test";
import { previewCheckoutOutgoingCrate } from "./checkout-outgoing-empty-crate.ts";
import { matchSaleEmpties, emptyEmptiesV2 } from "./sale-empties.ts";
import { emptySaleDraft, type SaleCatalog } from "./sale-builder.ts";

const id = (n: number) => "a7300000-0000-4000-9000-" + String(n).padStart(12, "0");
const crate = { id:id(1),businessId:id(2),pocketCount:12,family:"IB",isLegacy:false };
const input = {
  businessId:id(2),customerId:id(3),selectedCrateId:id(1),confirmedCrateId:id(1),
  quantity:1,observedAvailable:4,
};

test("a separately issued crate changes only crate stock and crate obligation", () => {
  const result = previewCheckoutOutgoingCrate(input,crate);
  assert.equal(result.kind,"ready");
  if(result.kind!=="ready") return;
  assert.equal(result.emptyCrateStockDelta,-1);
  assert.equal(result.customerCrateOwedDelta,1);
  assert.equal(result.pocketCount,12);
  const products = [
    {id:id(4),name:"First drink",bottles_per_crate:24,crate_type_id:id(5),bottle_type:"A"},
    {id:id(6),name:"Second drink",bottles_per_crate:12,crate_type_id:crate.id,bottle_type:"B"},
  ].map(p=>({...p,size:null,image_url:null,full_crate_price:10000,half_crate_price:5000,
    quarter_crate_price:2500,bottle_price:500,available:100,crate_type:{name:p.name+" crate",is_legacy:false,
      pocket_count:p.bottles_per_crate,empty_family:"IB"},bottles_returnable:true}));
  const catalog:SaleCatalog={
    products,customers:[],swapRules:[],
    crateTypes:[{id:crate.id,name:"IB crate",pocket_count:12,is_legacy:false},
      {id:id(5),name:"Second crate",pocket_count:24,is_legacy:false}],
  };
  const draft={...emptySaleDraft,customerId:id(3),
    lines:products.map(p=>({productId:p.id,quantity:{crates:0,fraction:2 as const,bottles:0}})),
    emptiesV2:{...emptyEmptiesV2, mode:"actual" as const, nothingReturned:true as const}};
  const drinks = matchSaleEmpties(draft,catalog);
  assert.deepEqual(drinks.lines.map(line=>[line.bottlesOut,line.cratesOut]),[[12,0],[6,0]]);
  assert.equal(drinks.lines.reduce((sum,line)=>sum+line.bottlesOwed,0),18);
});

test("pocket count cannot substitute for the exact crate type or valid verified stock",()=>{
  assert.equal(previewCheckoutOutgoingCrate(input,{...crate,id:id(5)}).kind,"identity-required");
  assert.equal(previewCheckoutOutgoingCrate(input,{...crate,businessId:id(5)}).kind,"identity-required");
  assert.equal(previewCheckoutOutgoingCrate(input,{...crate,isLegacy:true}).kind,"identity-required");
  assert.equal(previewCheckoutOutgoingCrate({...input,observedAvailable:null},crate).kind,"stock-unverified");
  assert.equal(previewCheckoutOutgoingCrate({...input,observedAvailable:0},crate).kind,"not-enough-stock");
});
