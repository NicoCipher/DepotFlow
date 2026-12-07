import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutDraftStorage } from "./checkout-draft-scope.ts";

test("the original checkout keeps its exact keys and migration path", () => {
  assert.deepEqual(checkoutDraftStorage({ kind:"shop",ownerId:"one" }),{
    key:"depotflow:sale-drafts:v2:one",
    previousKey:"depotflow:sale-builder:v1:one",
  });
});

test("depot drafts are isolated by owner and depot and never read original records", () => {
  const keys=[
    checkoutDraftStorage({kind:"depot",ownerId:"one",businessId:"a"}),
    checkoutDraftStorage({kind:"depot",ownerId:"one",businessId:"b"}),
    checkoutDraftStorage({kind:"depot",ownerId:"two",businessId:"a"}),
  ];
  assert.equal(new Set(keys.map(x=>x.key)).size,3);
  assert.ok(keys.every(x=>x.previousKey===null));
  assert.ok(keys.every(x=>x.key!==checkoutDraftStorage({kind:"shop",ownerId:"one"}).key));
});

test("scope identity tuple separators cannot collide", () => {
  assert.notEqual(
    checkoutDraftStorage({kind:"depot",ownerId:"a:b",businessId:"c"}).key,
    checkoutDraftStorage({kind:"depot",ownerId:"a",businessId:"b:c"}).key,
  );
});
