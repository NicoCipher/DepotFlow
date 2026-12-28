import assert from "node:assert/strict";
import test from "node:test";
import {canUsePurchaseOnlyNbPool,plannedPurchaseProducts,reviewDelivery,type DeliveryProduct} from "./stock-deliveries.ts";
import {classifyCataloguePurchaseChoices} from "./purchase-catalogue.ts";
import {parsePurchaseDraft} from "./purchase-draft.ts";
const medium={catalogueId:"8c0fed6f-0241-4f32-b8fa-a35b16da2e69",purchaseOnly:true,units:20,returnable:true,
  family:"NB",pockets:20,variant:"medium-heineken20",legacy:false};
test("only the exact linked and returnable inactive Medium pack can use the NB pool",()=>{
  assert.equal(canUsePurchaseOnlyNbPool(medium),true);
  for(const changes of [{units:12},{pockets:12},{legacy:true},{family:"Guinness"},{returnable:false},
    {variant:"nb-radler20"},{catalogueId:"unrelated"},{purchaseOnly:false}]) assert.equal(canUsePurchaseOnlyNbPool({...medium,...changes}),false);
});
test("a repeat delivery defaults to zero out and verifies explicit pooled empties separately",()=>{
  const p: DeliveryProduct={id:"p",name:"Medium Heineken",image:null,crateTypeId:"crate",crateName:"Medium Heineken crate",
    bottlesPerCrate:20,stock:40,empties:0,returnable:true,purchaseOnly:true,brewery:"NB",returnedSets:3};
  const base={productId:"p",crates:"1",cost:"18500"};
  assert.equal(reviewDelivery([base],[p]).lines[0].full_crates_out,0);
  assert.throws(()=>reviewDelivery([{...base,returnedOut:"1"}],[p]));
  const line=reviewDelivery([{...base,returnedOut:"1",fullCratesOut:"1"}],[p]).lines[0];
  assert.equal(line.brewery_returns_out,1);
  assert.equal(line.expected_brewery_returns,3);
  assert.equal(line.expected_empties,0);
});

const tigerId="2293e9e3-f9a3-4216-940d-07a644710868";
const crateId="e2258000-0000-4000-9000-000000000393";
const productId="e2258000-0000-4000-9000-000000000394";
const tigerNb={catalogueId:tigerId,crateId,sets:2};
const planned={id:productId,crateName:"Star Radler crate",crateId,empties:0,tigerNb};
const option={units:20,ready:true,alreadySetUp:false,planned};
const choice={id:tigerId,name:"Tiger",image:null,firstPurchase:option};

test("repeat Tiger requires the server-approved Radler link and its own bottle",()=>{
  const tiger={...medium,catalogueId:tigerId,variant:"nb-radler20",crateId,bottleType:"Tiger",
    option:{...option,alreadySetUp:true}};
  assert.equal(canUsePurchaseOnlyNbPool(tiger),true);
  for(const changes of [{variant:medium.variant},{pockets:12},{family:"Guinness"},
    {catalogueId:medium.catalogueId},{legacy:true},{returnable:false},{units:24},
    {option:undefined},{option},{crateId:"other"},{bottleType:"Radler"},{purchaseOnly:false}])
    assert.equal(canUsePurchaseOnlyNbPool({...tiger,...changes}),false);
});

test("a stale or ambiguous Tiger link cannot supply a planned NB purchase",()=>{
  assert.deepEqual(classifyCataloguePurchaseChoices([choice],[],"Tiger",true).first,[]);
  for(const changes of [{units:12},{ready:false},{alreadySetUp:true},
      {planned:{...planned,guinnessSets:1}},{planned:{...planned,crateId:null}},
      {planned:{...planned,tigerNb:undefined}},{planned:{...planned,tigerNb:{...tigerNb,sets:-1}}}])
    assert.deepEqual(plannedPurchaseProducts([{...choice,firstPurchase:{...option,...changes}}]),[]);
  assert.deepEqual(plannedPurchaseProducts([{...choice,name:"Goldberg Black"}]),[]);
  assert.deepEqual(plannedPurchaseProducts([{...choice,id:medium.catalogueId}]),[]);
});

test("restored mixed purchase rechecks NB availability and never spends one set twice",()=>{
  const [tiger]=plannedPurchaseProducts([choice]);
  assert.equal(tiger.bottleType,"Tiger");
  assert.equal(tiger.crateTypeId,crateId);
  const other={...tiger,id:"e2258000-0000-4000-9000-000000000395",name:"Medium Heineken",
    catalogueId:medium.catalogueId,firstCatalogueId:undefined,bottleType:"Medium Heineken",
    crateTypeId:"e2258000-0000-4000-9000-000000000396",crateName:"Medium Heineken crate"};
  const entries=[tiger,other].map(row=>({productId:row.id,crates:"1",cost:"15500",
    fullCratesOut:"1",returnedOut:"1"}));
  const restored=parsePurchaseDraft(JSON.stringify({date:"2026-01-01",entries,edit:null}));
  assert.ok(restored);
  const ready=reviewDelivery(restored.entries,[tiger,other]);
  assert.equal(ready.total,31000);
  assert.deepEqual(ready.lines.map(line=>line.expected_brewery_returns),[2,1]);
  assert.equal(ready.lines[0].catalogue_id,tigerId);
  assert.throws(()=>reviewDelivery(restored.entries,[other]));
  assert.throws(()=>reviewDelivery(restored.entries,[tiger,other].map(p=>({...p,returnedSets:1}))),/Not enough/);
  assert.throws(()=>reviewDelivery([{productId,crates:"1",cost:"15500"}],[tiger]),/full empties/);
  const noSwap=reviewDelivery([{productId,crates:"1",cost:"15500",fullCratesOut:"0"}],[tiger]);
  assert.equal(noSwap.lines[0].brewery_returns_out,undefined);
});
