import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyCataloguePurchaseChoices, purchaseCatalogueMatches, unavailablePurchaseChoices } from "./purchase-catalogue.ts";

const catalogue = [
  { id: "regular-12", name: "Heineken", image: null },
  { id: "medium-20", name: "Medium Heineken", image: null },
  { id: "can", name: "Heineken Can", image: null },
];

test("show the medium crate in purchase search without confusing it with regular Heineken or cans", () => {
  const walnik = [{ catalogueId: "regular-12" }];
  assert.deepEqual(unavailablePurchaseChoices(catalogue, walnik, "m heineken").map(x=>x.id), ["medium-20"]);
  assert.deepEqual(unavailablePurchaseChoices(catalogue, walnik, "HEINEKEN").map(x=>x.id), ["medium-20", "can"]);
  assert.equal(purchaseCatalogueMatches("Medium Heineken", "  Heineken  MED "), true);
});

test("the same catalogue stays available to browse across depots, but readiness only follows that depot's exact link", () => {
  assert.deepEqual(unavailablePurchaseChoices(catalogue, [{ catalogueId: "medium-20" }]).map(x=>x.id), ["regular-12", "can"]);
  assert.deepEqual(unavailablePurchaseChoices(catalogue, [{}, { catalogueId: null }]).map(x=>x.id), ["regular-12", "medium-20", "can"]);
  assert.deepEqual(unavailablePurchaseChoices(catalogue, [], "not found"), []);
});

test("first purchases belong with ready drinks, never with unavailable catalogue items", () => {
  const verified = { ...catalogue[1], firstPurchase: { units: 20, ready: true, alreadySetUp: false } };
  const unverifiable = { ...catalogue[2], firstPurchase: { units: 24, ready: false, alreadySetUp: false } };
  const source = [catalogue[0], verified, unverifiable];
  assert.deepEqual(classifyCataloguePurchaseChoices(source, [{ catalogueId: "regular-12" }], "heineken", true),
    { first: [verified], unavailable: [unverifiable] });
  assert.deepEqual(classifyCataloguePurchaseChoices(source, [{ catalogueId: "medium-20" }], "heineken", true),
    { first: [], unavailable: [catalogue[0], unverifiable] });
  assert.deepEqual(classifyCataloguePurchaseChoices(source, [], "medium", false),
    { first: [], unavailable: [verified] });
  const alreadyAdded = { ...verified, firstPurchase: { ...verified.firstPurchase, alreadySetUp: true } };
  assert.deepEqual(classifyCataloguePurchaseChoices([alreadyAdded], [], "medium", true),
    { first: [], unavailable: [alreadyAdded] });
});
