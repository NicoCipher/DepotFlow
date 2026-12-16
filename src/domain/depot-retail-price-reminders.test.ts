import assert from "node:assert/strict";
import test from "node:test";
import { needsRetailPriceReminder, readRetailPriceReminderIds } from "./depot-retail-price-reminders.ts";

const drink = "89e00000-0000-4000-9000-000000000041";

test("only explicitly marked drinks without prices need attention", () => {
  assert.equal(needsRetailPriceReminder(null, false), false);
  assert.equal(needsRetailPriceReminder(null, true), true);
  assert.equal(needsRetailPriceReminder(0, true), true);
  assert.equal(needsRetailPriceReminder(500, true), false);
});

test("malformed, repeated or oversized reminder lists do not feed Home", () => {
  assert.deepEqual(readRetailPriceReminderIds([]), []);
  assert.deepEqual(readRetailPriceReminderIds([drink]), [drink]);
  for (const value of [null, 4, [drink, drink], ["invalid"], Array(101).fill(drink)]) {
    assert.equal(readRetailPriceReminderIds(value), null);
  }
});
