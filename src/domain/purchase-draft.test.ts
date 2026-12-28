import assert from "node:assert/strict";
import test from "node:test";
import {parsePurchaseDraft,parseFirstPackDraft,purchaseDraftKey} from "./purchase-draft.ts";
const product="f6b03104-18c3-4fca-87d8-758091c3aa84";
const saved={date:"2026-12-12",entries:[{productId:product,crates:"2",cost:"18500",fullCratesOut:"1",returnedOut:"1"}],edit:null};
test("editable purchase inputs resume while verification and submission state are ignored",()=>{
  assert.deepEqual(parsePurchaseDraft(JSON.stringify({...saved,requestId:product,expected_stock:500})),
    {...saved,firstId:undefined});
  assert.notEqual(purchaseDraftKey("owner-a","depot-a"),purchaseDraftKey("owner-b","depot-a"));
  assert.notEqual(purchaseDraftKey("owner-a","depot-a"),purchaseDraftKey("owner-a","depot-b"));
  assert.notEqual(purchaseDraftKey("owner-a",null),purchaseDraftKey("owner-a","depot-a"));
});
test("corrupted draft, repeated rows and values outside editable shapes are rejected",()=>{
  for(const raw of ["{",JSON.stringify(null),JSON.stringify({...saved,date:"tomorrow"}),
    JSON.stringify({...saved,entries:[...saved.entries,...saved.entries]}),
    JSON.stringify({...saved,edit:{...saved.entries[0],cost:"Infinity"}}),
    JSON.stringify({...saved,firstId:"other-depot"})]) assert.equal(parsePurchaseDraft(raw),null);
});
test("a new catalogue pack resumes input but never a stored submission or expected empty balance",()=>{
  const fields={date:"2026-12-12",crates:"2",cost:"14000",emptySource:"nb"};
  assert.deepEqual(parseFirstPackDraft(JSON.stringify({...fields,requestId:product,expectedNbReturns:100})),fields);
  assert.equal(parseFirstPackDraft(JSON.stringify({...fields,emptySource:"somewhere else"})),null);
});
