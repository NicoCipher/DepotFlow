import assert from "node:assert/strict";
import test from "node:test";
import { depotHomeAttentionStatus } from "./depot-home-attention-status.ts";

const checked = { firstPriceCount: 0, retailPriceCount: 2, lowStockCount: 1 };

test("verified zero and nonzero counts don't add a warning", () => {
  assert.equal(depotHomeAttentionStatus(checked), null);
  assert.equal(depotHomeAttentionStatus({ firstPriceCount: 0, retailPriceCount: 0, lowStockCount: 0 }), null);
});

test("failed or incomplete stock checks get a fallback, even with known price alerts", () => {
  assert.match(depotHomeAttentionStatus({ ...checked, lowStockCount: null })!, /Open Stock/);
});

test("either unknown price check gets a fallback, separate from verified low stock", () => {
  for (const key of ["firstPriceCount", "retailPriceCount"] as const) {
    assert.match(depotHomeAttentionStatus({ ...checked, [key]: null })!, /Open Selling price/);
  }
});

test("multiple unavailable providers produce one short status", () => {
  assert.equal(depotHomeAttentionStatus({ firstPriceCount: null, retailPriceCount: 0, lowStockCount: null }),
    "Stock and pricing alerts couldn't be checked. You can still open Stock and Selling price.");
});
