import assert from "node:assert/strict";
import { test } from "node:test";
import { availablePackingOptions, parsePackingOptions, uncratedDrinkCount, validPackingSelection } from "./packing-crate-selection.ts";

const option = {id:"nb",label:"NB crate",available:2};
const large = {id:"ib",label:"Trophy crate",available:3};
const pick = {crateTypeId:"nb",quantity:1};
test("whole crates don't count as loose, and half crates and loose bottles do", () => {
 const q = {crates:1,bottles:2,fraction:2};
 const p = [{id:"drink",bottles_per_crate:12}];
 assert.equal(uncratedDrinkCount([{productId:"drink",quantity:q}],p),8);
 assert.equal(uncratedDrinkCount([{productId:"drink",quantity:{...q,bottles:0,fraction:0}}],p),0);
 assert.equal(uncratedDrinkCount([{productId:"unknown",quantity:q}],p),0);
});
test("no extra requirement on ordinary checkout; any explicit selection needs a named customer and loose stock", () => {
 assert.equal(validPackingSelection([],[],false,0),true);
 assert.equal(validPackingSelection([pick],[option],false,2),false);
 assert.equal(validPackingSelection([pick],[option],true,0),false);
 assert.equal(validPackingSelection([pick],[option],true,2),true);
});
test("changed stock, repeated crate identities and quantity over loose bottles block the selection", () => {
 for (const bad of [[pick,pick],[{...pick,quantity:3}],[{...pick,quantity:1.5}]])
   assert.equal(validPackingSelection(bad,[option,large],true,10),false);
 assert.equal(validPackingSelection([pick,{crateTypeId:"ib",quantity:1}],[option,large],true,1),false);
 assert.equal(validPackingSelection([pick],[{...option,available:0}],true,2),false);
 assert.deepEqual(availablePackingOptions([option,option,large]),[large]);
});

test("malformed or duplicate API options do not expose a partial stock list", () => {
 const crate={id:"a7300000-0000-4000-9000-000000000002",label:"Exact crate",available:2};
 assert.deepEqual(parsePackingOptions([crate]),[crate]);
 assert.deepEqual(parsePackingOptions([]),[]);
 for(const malformed of [[crate,crate],[crate,option],[{...crate,available:"2"}],[{...crate,label:""}],{}])
  assert.equal(parsePackingOptions(malformed),undefined);
});
