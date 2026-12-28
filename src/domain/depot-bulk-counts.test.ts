import test from "node:test";
import assert from "node:assert/strict";
import { parseBulkDrinkCounts } from "./depot-bulk-counts.ts";
const id = "ab940000-0000-4000-8000-000000000002";
const pending = { catalogueId: id, pockets: null, ready: false, needsMappingReview: false, fullCrates: null, looseBottles: null };
test("unknown pack keeps blank distinct from a counted zero without claiming any crates", () => {
  const zero = { ...pending, looseBottles: 0, needsMappingReview: true };
  assert.deepEqual(parseBulkDrinkCounts([pending]), [pending]);
  assert.deepEqual(parseBulkDrinkCounts([zero]), [zero]);
  assert.equal(parseBulkDrinkCounts([{ ...zero, fullCrates: 0 }]), null);
  assert.equal(parseBulkDrinkCounts([{ ...zero, pockets: 12 }]), null);
});
test("whole catalogue batches are accepted while duplicate IDs are rejected", () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ ...pending, catalogueId: `ab940000-0000-4000-8000-${i.toString().padStart(12, "0")}` }));
  assert.equal(parseBulkDrinkCounts(rows)?.length, 50);
  assert.equal(parseBulkDrinkCounts([...rows, rows[0]]), null);
});

test("count-only carton metadata is optional for old crates and cannot attach to a single-unit row", () => {
  const carton = { ...pending, pockets: 24, ready: true, countPackKind: "carton_cans" };
  assert.deepEqual(parseBulkDrinkCounts([carton]), [carton]);
  assert.equal(parseBulkDrinkCounts([{ ...carton, pockets: null }]), null);
  assert.equal(parseBulkDrinkCounts([{ ...carton, countPackKind: "returns" }]), null);
});
