import assert from "node:assert/strict";
import test from "node:test";
import { DEPOT_HOME_STOCK_LIMIT, depotLowStockCount } from "./depot-low-stock-attention.ts";

const DEPOT = "e9600000-0000-4000-8000-000000000001";
const OTHER = "e9600000-0000-4000-8000-000000000002";
const product = (index: number, units: number | null, changes = {}) => {
  const id = `e9600000-0000-4000-9000-${String(index).padStart(12, "0")}`;
  return {
    id, business_id: DEPOT, is_active: true, bottles_returnable: true, bottles_per_crate: 20,
    stock: units === null ? null : { product_id: id, total_bottles: units }, ...changes,
  };
};

test("counts measured zero through exactly one crate, not a crate plus a single bottle", () => {
  const rows = [product(1, 0), product(2, 19), product(3, 20), product(4, 21), product(5, null)];
  assert.equal(depotLowStockCount(DEPOT, rows, rows.length), 3);
  assert.equal(depotLowStockCount(DEPOT, [product(1, 25), product(2, null)], 2), 0);
  assert.equal(depotLowStockCount(DEPOT, [], 0), 0);
});

test("a partial, over-limit or unknown count never becomes a stock alert", () => {
  const rows = [product(1, 0)];
  assert.equal(depotLowStockCount(DEPOT, rows, 2), null);
  assert.equal(depotLowStockCount(DEPOT, rows, null), null);
  assert.equal(depotLowStockCount(DEPOT, null, 0), null);
  assert.equal(depotLowStockCount(DEPOT, [], "0"), null);
  const bounded = Array.from({ length: DEPOT_HOME_STOCK_LIMIT + 1 }, (_, i) => product(i, 1));
  assert.equal(depotLowStockCount(DEPOT, bounded, bounded.length), null);
  assert.equal(depotLowStockCount(DEPOT, bounded.slice(1), DEPOT_HOME_STOCK_LIMIT), DEPOT_HOME_STOCK_LIMIT);
});

test("one wrong-depot, duplicate, inactive, sealed, or wrong-FK row invalidates the snapshot", () => {
  const good = product(10, 1);
  for (const bad of [
    product(1, 0, { business_id: OTHER }),
    product(1, 0, { is_active: false }),
    product(1, 0, { bottles_returnable: false }),
    product(1, 0, { stock: { product_id: good.id, total_bottles: 0 } }),
    { ...good, id: good.id.toUpperCase(), stock: { ...good.stock, product_id: good.id.toUpperCase() } },
  ]) {
    assert.equal(depotLowStockCount(DEPOT, [good, bad], 2), null);
  }
});

test("malformed stock or pack units are unknown, never coerced to zero", () => {
  const good = product(1, 0);
  for (const units of ["0", null, -1, 1.5, Infinity, 2_147_483_648]) {
    assert.equal(depotLowStockCount(DEPOT, [{ ...good, stock: { ...good.stock, total_bottles: units } }], 1), null);
  }
  for (const count of ["20", 0, -1, 12.5, null]) {
    assert.equal(depotLowStockCount(DEPOT, [{ ...good, bottles_per_crate: count }], 1), null);
  }
  assert.equal(depotLowStockCount(DEPOT, [{ ...good, stock: [] }], 1), null);
  assert.equal(depotLowStockCount(DEPOT, [{ ...good, stock: undefined }], 1), null);
});
