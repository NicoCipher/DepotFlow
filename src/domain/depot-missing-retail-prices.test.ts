import assert from "node:assert/strict";
import { test } from "node:test";
import { depotMissingRetailPriceIds } from "./depot-missing-retail-prices.ts";

const bigIce = {
  id: "big-ice", available: 12, bottle_price: null, bottles_per_crate: 12,
  bottles_returnable: true, bottle_type: "ice", crate_type: {
    name: "Guinness 12", is_legacy: false, pocket_count: 12, empty_family: "guinness",
  },
};

test("Home sees a stocked drink with no price without a tap, even at one crate or a loose bottle", () => {
  assert.deepEqual(depotMissingRetailPriceIds([
    bigIce, {...bigIce, id: "loose", available: 1, bottle_price: 0},
  ]), ["big-ice", "loose"]);
});

test("priced drinks, uncounted drinks and other setup problems do not appear as missing retail prices", () => {
  assert.deepEqual(depotMissingRetailPriceIds([
    {...bigIce, bottle_price: 500}, {...bigIce, available: 0},
    {...bigIce, available: null}, {...bigIce, available: 1.5},
    {...bigIce, crate_type: null}, {...bigIce, crate_type: {...bigIce.crate_type, pocket_count: 20}},
    {...bigIce, bottle_type: null},
  ]), []);
});
