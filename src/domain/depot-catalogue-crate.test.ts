import assert from "node:assert/strict";
import test from "node:test";
import { parseCatalogueCrates } from "./depot-catalogue-crate.ts";

const regular = { catalogueId: "regular", label: "Regular NB crate", pockets: 12, setupReady: true };
test("keeps exact catalogue variants distinct without guessing a carton mapping", () => {
  assert.deepEqual(parseCatalogueCrates({ version: 2, drinks: [
    regular, { catalogueId: "black", label: "NB 20", pockets: 20, setupReady: false },
    { catalogueId: "can", label: "Can", pockets: null, setupReady: true },
  ] }), [
    { ...regular, version: 2 },
    { catalogueId: "black", label: "NB 20", pockets: 20, setupReady: false, version: 2 },
  ]);
});
test("fails closed on duplicate catalogue entries or an invalid release", () => {
  assert.deepEqual(parseCatalogueCrates({ version: 2, drinks: [regular, { ...regular, pockets: 20 }] }), []);
  assert.deepEqual(parseCatalogueCrates({ version: "2", drinks: [regular] }), []);
});
