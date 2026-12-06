import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDepositPrice, readDepotDepositPriceSettings } from "./depot-deposit-price-settings.ts";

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
