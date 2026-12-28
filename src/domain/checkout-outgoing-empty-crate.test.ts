import assert from "node:assert/strict";
import { test } from "node:test";
import { previewCheckoutOutgoingCrate, previewCheckoutOutgoingCrates } from "./checkout-outgoing-empty-crate.ts";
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

const issueSelections = [
  { crateTypeId: id(10), family: "IB", pocketCount: 20, quantity: 1, observedAvailable: 3 },
  { crateTypeId: id(11), family: "NB", pocketCount: 12, quantity: 1, observedAvailable: 4 },
  { crateTypeId: id(12), family: "Guinness", pocketCount: 12, quantity: 1, observedAvailable: 6 },
  { crateTypeId: id(13), family: "Guinness", pocketCount: 24, quantity: 1, observedAvailable: 5 },
];
const issueStock = new Map(issueSelections.map(s => [s.crateTypeId, {
  id: s.crateTypeId, businessId: input.businessId, family: s.family,
  pocketCount: s.pocketCount, isLegacy: false, available: s.observedAvailable,
}]));

test("review keeps four exact outgoing empty types distinct and stable on retry", () => {
  const result = previewCheckoutOutgoingCrates(input, issueSelections, issueStock);
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.deepEqual(result.crates.map(c => [c.family, c.pocketCount, c.emptyCrateStockDelta, c.customerCrateOwedDelta]), [
    ["IB", 20, -1, 1], ["NB", 12, -1, 1], ["Guinness", 12, -1, 1], ["Guinness", 24, -1, 1],
  ]);
  assert.deepEqual(previewCheckoutOutgoingCrates(input, [...issueSelections].reverse(), issueStock), result);
});

test("one duplicate, stale, mismatched, foreign or short crate blocks the whole review", () => {
  assert.equal(previewCheckoutOutgoingCrates(input, [...issueSelections, issueSelections[0]], issueStock).kind, "invalid-selection");
  assert.equal(previewCheckoutOutgoingCrates(input, [], issueStock).kind, "invalid-selection");
  const changed = (attributes: Partial<(typeof issueSelections)[number]>) =>
    previewCheckoutOutgoingCrates(input, [...issueSelections.slice(0, -1), {...issueSelections[3], ...attributes}], issueStock);
  assert.deepEqual(changed({ quantity: 6 }), { kind: "not-enough-stock", crateTypeId: id(13) });
  assert.deepEqual(changed({ observedAvailable: 6 }), { kind: "review-changed", crateTypeId: id(13) });
  assert.deepEqual(changed({ pocketCount: 12 }), { kind: "review-changed", crateTypeId: id(13) });
  const foreign = new Map(issueStock);
  foreign.set(id(13), { ...issueStock.get(id(13))!, businessId: id(99) });
  assert.deepEqual(previewCheckoutOutgoingCrates(input, issueSelections, foreign), { kind: "identity-required", crateTypeId: id(13) });
});
