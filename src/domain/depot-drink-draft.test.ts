import { test } from "node:test";
import assert from "node:assert/strict";
import { depotDrinkDraftKey, eligibleDrinkChoices, parseSavedDrinkChoices } from "./depot-drink-draft.ts";

test("device choices retain the existing owner's depot key", () => {
  assert.equal(depotDrinkDraftKey("owner-a", "depot-a"), "depotflow:drink-selection:v1:owner-a:depot-a");
  assert.notEqual(depotDrinkDraftKey("owner-a", "depot-a"), depotDrinkDraftKey("owner-b", "depot-a"));
  assert.notEqual(depotDrinkDraftKey("owner-a", "depot-a"), depotDrinkDraftKey("owner-a", "depot-b"));
});
test("drafts exclude priced, missing and duplicate catalogue IDs", () => {
  const eligible = eligibleDrinkChoices(["first", "second"], [null, "first"]);
  assert.deepEqual(parseSavedDrinkChoices('["first","second","retired","second",true]', eligible), ["second"]);
});
test("cleared, absent and invalid-shape drafts are not progress", () => {
  for (const value of [null, "[]", '{"id":"drink"}']) {
    assert.deepEqual(parseSavedDrinkChoices(value, ["drink"]), []);
  }
  assert.throws(() => parseSavedDrinkChoices("malformed", ["drink"]), SyntaxError);
});
