import { test } from "node:test";
import assert from "node:assert/strict";
import { completeBreweryChoices, reviewDelivery, type DeliveryProduct } from "./stock-deliveries.ts";
const medium: DeliveryProduct = {id:"medium",name:"Medium Heineken",image:null,crateTypeId:"medium20",
  crateName:"Medium Heineken crate",bottlesPerCrate:20,stock:0,empties:0,returnable:true,brewery:"NB",returnedSets:10};
const inTwo={productId:medium.id,crates:"2",cost:"8187"};
test("explicit zero records two full crates without assuming an empties exchange",()=>{
  const d=reviewDelivery([{...inTwo,fullCratesOut:"0"}],[medium]);
  assert.equal(d.total,16374);assert.equal(d.lines[0].full_crates_out,0);
  assert.equal(d.lines[0].expected_empties,0);assert.equal(d.cratesOut,0);assert.deepEqual(completeBreweryChoices(d.items),[]);
  assert.throws(()=>reviewDelivery([inTwo],[medium]),/Not enough matching/);
});
test("only actual outgoing crates use matching or brewery stock; invalid counts are refused",()=>{
  const d=reviewDelivery([{...inTwo,fullCratesOut:"1",returnedOut:"1"}],[medium]);
  assert.equal(d.lines[0].brewery_returns_out,1);assert.equal(d.returnsOut,1);
  assert.equal(completeBreweryChoices(d.items)[0].required,1);
  for(const invalid of ["3","0.5","-1"]) assert.throws(()=>reviewDelivery([{...inTwo,fullCratesOut:invalid}],[medium]),/Check what went out/);
  assert.throws(()=>reviewDelivery([{...inTwo,fullCratesOut:"0",returnedOut:"1"}],[medium]),/Check what went out/);
});

test("a purchase-only drink can be received again without implicitly deducting empties",()=>{
  const incoming={...medium,purchaseOnly:true,stock:20,brewery:undefined,returnedSets:0};
  const draft=reviewDelivery([inTwo],[incoming]);
  assert.equal(draft.cratesOut,0);
  assert.equal(draft.lines[0].full_crates_out,0);
  assert.equal(draft.lines[0].expected_stock,20);
  assert.equal(draft.total,16374);
});
