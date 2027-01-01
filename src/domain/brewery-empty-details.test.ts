import assert from "node:assert/strict";
import test from "node:test";
import { groupBreweryEmptyDetails } from "./brewery-empty-details.ts";

test("separate Goldberg bottles from crate stock without inferring full sets", () => {
  const crate = { id: "nb12", name: "Regular NB crate", quantity: 6, detail: "12 pockets" };
  const b = { id: "Goldberg", name: "Goldberg", quantity: 52 };
  const result = groupBreweryEmptyDetails({ crates: [{ ...crate, family: "NB" }],
    bottles: [b], bottleFamilies: [{ bottleType: b.id, family: "NB" }, { bottleType: b.id, family: "NB" }] });
  assert.deepEqual(result.NB, { crates: [crate], bottles: [b] });
  assert.deepEqual(result.IB, { crates: [], bottles: [] });
});

test("ambiguous and unlinked opening bottle types stay visible outside breweries", () => {
  const b = { id: "Unlinked", name: "Unlinked", quantity: 26 };
  const c = { id: "Conflicting", name: "Conflicting", quantity: 2 };
  const result = groupBreweryEmptyDetails({ crates: [], bottles: [b, c], bottleFamilies: [
    { bottleType: c.id, family: "NB" }, { bottleType: c.id, family: "Guinness" },
  ] });
  assert.deepEqual(result.unassigned.bottles, [b, c]);
  assert.deepEqual(result.NB.bottles, []);
});

test("a failed read is not zero", () => {
  const result = groupBreweryEmptyDetails({ crates: null, bottles: [], bottleFamilies: null });
  assert.deepEqual(result.NB, { crates: null, bottles: null });
});
