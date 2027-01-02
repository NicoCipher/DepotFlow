import assert from "node:assert/strict";
import { test } from "node:test";
import { fixedCompleteDepositPrice, parseDepositPrice, readDepotDepositPriceSettings } from "./depot-deposit-price-settings.ts";

test("blank deposit pricing stays unset and invalid input never clears a saved rate", () => {
  assert.equal(parseDepositPrice(""), null);
  assert.equal(parseDepositPrice(" 150 "), 150);
  assert.equal(parseDepositPrice("2147483647"), 2147483647);
  for (const value of [null, "0", "150.5", "-100", "1e2", "1,000", "2147483648"]) {
    assert.equal(parseDepositPrice(value), undefined);
  }
});

test("settings can start empty and keep the saved fingerprint even if packaging needs review", () => {
  const empty = { revision:0, bottleAmount:null, availableCrates:[], crates:[], packagingChanged:false };
  assert.deepEqual(readDepotDepositPriceSettings(empty),empty);
  const id = "a7300000-0000-4000-9000-000000000011";
  const changed = {
    ...empty, revision:2, packagingChanged:true,
    availableCrates:[{ id, name:"NB crate", family:"NB", pockets:12, physicalIdentity:"a".repeat(32) }],
    crates:[{ crateTypeId:id, pockets:20, completeAmount:3200, crateOnlyAmount:null, physicalIdentity:"b".repeat(32) }],
  };
  assert.deepEqual(readDepotDepositPriceSettings(changed),changed);
  assert.equal(readDepotDepositPriceSettings({ ...changed, crates:[...changed.crates,...changed.crates] }),null);
  assert.equal(readDepotDepositPriceSettings({ ...changed, bottleAmount:0 }),null);
});

test("standard complete-set prices use saved bottle and bare-crate amounts", () => {
  assert.equal(fixedCompleteDepositPrice(500, 2500, 12), 8500);
  assert.equal(fixedCompleteDepositPrice(500, 2500, 20), 12500);
  assert.equal(fixedCompleteDepositPrice(500, 2500, 24), 14500);
  assert.equal(fixedCompleteDepositPrice(300, 1500, 12), 5100);
  for (const [bottle, crate, count] of [[null,2500,12],[500,null,12],[0,2500,12],[500,-2500,12],[500,2500,0],[500,2500,121],[2147483647,2500,12]] as const) {
    assert.equal(fixedCompleteDepositPrice(bottle,crate,count),null);
  }
});
