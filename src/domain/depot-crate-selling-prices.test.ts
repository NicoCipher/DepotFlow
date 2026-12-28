import test from "node:test";
import assert from "node:assert/strict";
import {
  parseDepotPriceInput,
  parseExpectedDepotPrice,
  readDepotCrateSellingPrices,
} from "./depot-crate-selling-prices.ts";

test("accepts only positive whole prices in the catalogue's ₦50 steps", () => {
  assert.equal(parseDepotPriceInput("9300"), 9300);
  assert.equal(parseDepotPriceInput("10800"), 10800);
  assert.equal(parseDepotPriceInput("2147483600"), 2147483600);
  for (const value of ["0", "9301", "9,300", "-50", "9300.0", "1e4", "2147483650", "", null, 9300]) {
    assert.equal(parseDepotPriceInput(value), null);
  }
});

test("initially unset price differs from missing or invalid form values", () => {
  assert.equal(parseExpectedDepotPrice(""), null);
  assert.equal(parseExpectedDepotPrice("0"), 0);
  assert.equal(parseExpectedDepotPrice("9200"), 9200);
  assert.equal(parseExpectedDepotPrice("2147483648"), undefined);
  assert.equal(parseExpectedDepotPrice(null), undefined);
});

test("rejects malformed price lists instead of mixing partially trusted rows", () => {
  const row = {
    id: "afda0000-0000-4000-b000-000000000002",
    name: "Trophy", size: "60 cl", price: 9300, revision: null,
  };
  assert.deepEqual(readDepotCrateSellingPrices([row]), [row]);
  assert.deepEqual(readDepotCrateSellingPrices([]), []);
  assert.equal(readDepotCrateSellingPrices([row, row]), null);
  for (const value of [{ ...row, price: -50 }, { ...row, revision: "foreign" }, { ...row, name: " " }, null]) {
    assert.equal(readDepotCrateSellingPrices([value]), null);
  }
});
