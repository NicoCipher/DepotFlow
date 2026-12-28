import assert from "node:assert/strict";
import { test } from "node:test";
import { customerHasOutstanding, readDirectoryObligations, sumOwed } from "./customer-overview.ts";

test("sum owed counts each exact empty obligation separately", () => {
  assert.equal(sumOwed([{ quantity: 2 }, { quantity: 1 }]), 3);
  assert.equal(sumOwed([{ quantity: 3 }, { quantity: 6 }]), 9);
  assert.equal(sumOwed([]), 0);
});

test("money, owed empties and held mismatches independently require attention", () => {
  assert.equal(customerHasOutstanding(0, 0, 0), false);
  assert.equal(customerHasOutstanding(5000, 0, 0), true);
  assert.equal(customerHasOutstanding(0, 1, 0), true);
  assert.equal(customerHasOutstanding(0, 0, 1), true);
  assert.equal(customerHasOutstanding(0, 0, 0, 1), true);
  assert.equal(customerHasOutstanding(0, 0, 0, 0), false);
  assert.equal(sumOwed([]), 0);
});

test("directory sums each customer's known obligations and distinguishes zero from an incomplete read", () => {
  const row = { business_id: "A", customer_id: "first", quantity: 3 };
  const data = [row, { ...row, quantity: 2 }];
  const totals = readDirectoryObligations("A", ["first", "second"], { data, count: 2, error: null });
  assert.deepEqual([...totals!], [["first", 5], ["second", 0]]);
  assert.equal(readDirectoryObligations("A", ["first"], { data, count: 3, error: null }), null);
  assert.equal(readDirectoryObligations("A", ["first"], { data, count: null, error: null }), null);
  assert.equal(readDirectoryObligations("A", ["first"], { data: [], count: 0, error: { message: "unavailable" } }), null);
  assert.equal(readDirectoryObligations("A", ["first"], { data: [{...row, business_id: "B"}], count: 1, error: null }), null);
  assert.equal(readDirectoryObligations("A", ["first"], { data: [{...row, customer_id: "other"}], count: 1, error: null }), null);
});
