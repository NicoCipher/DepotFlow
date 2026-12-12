import assert from "node:assert/strict";
import test from "node:test";
import {canUsePurchaseOnlyNbPool,reviewDelivery,type DeliveryProduct} from "./stock-deliveries.ts";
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

test("only canonical Tiger qualifies for the NB pool, not a similarly sized crate",()=>{
  const tiger = {...medium, catalogueId:"2293e9e3-f9a3-4216-940d-07a644710868", variant:"nb-radler20"};
  assert.equal(canUsePurchaseOnlyNbPool(tiger),true);
  for(const changes of [{variant:medium.variant},{pockets:12},{family:"Guinness"},
    {catalogueId:medium.catalogueId},{legacy:true},{returnable:false},{units:24}])
    assert.equal(canUsePurchaseOnlyNbPool({...tiger,...changes}),false);
});
