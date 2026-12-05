import test from "node:test";
import assert from "node:assert/strict";
import { openingPilotProgress } from "./depot-opening-progress.ts";
import type { BulkDrinkCount } from "./depot-bulk-counts.ts";

const a = "ab940000-0000-4000-8000-000000000002";
const b = "ab940000-0000-4000-8000-000000000003";
const row = (catalogueId: string, looseBottles: number | null): BulkDrinkCount => ({
  catalogueId, pockets: null, fullCrates: null, looseBottles, ready: false, needsMappingReview: false,
});
test("explicit zero completes a selected opening count", () => {
  assert.deepEqual(openingPilotProgress([row(a, 0),row(b, 7)],JSON.stringify([a,b]),[a,b]),
    { picked: 2, countedPicked: 2, countedTotal: 2, choicesKnown: true, done: true });
});
test("an outstanding selected drink is not counted; saved counts survive missing device choices", () => {
  assert.equal(openingPilotProgress([row(a, 0),row(b,null)],JSON.stringify([a,b]),[a,b]).done,false);
  for (const raw of [null,"","{broken","{}"]) {
    const state = openingPilotProgress([row(a, 0)],raw,[a,b]);
    assert.equal(state.countedTotal,1);
    assert.equal(state.done,false);
  }
});
