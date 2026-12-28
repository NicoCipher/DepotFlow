import assert from "node:assert/strict";
import test from "node:test";
import { isBlockedRetailDrink } from "./checkout-retail-reminder.ts";

test("only choosing Retail on a usable, unpriced drink can trigger a reminder", () => {
  assert.equal(isBlockedRetailDrink("retail", null, null), true);
  assert.equal(isBlockedRetailDrink("retail", 0, null), true);
  assert.equal(isBlockedRetailDrink("retail", 500, null), false);
  assert.equal(isBlockedRetailDrink("retail", null, "Setup incomplete"), false);
  assert.equal(isBlockedRetailDrink("wholesale", null, null), false);
  assert.equal(isBlockedRetailDrink(null, null, null), false);
});
