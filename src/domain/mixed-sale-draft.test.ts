import { test } from "node:test";
import assert from "node:assert/strict";
import { emptySaleDraft, readMixedSaleDraft, readSaleDraft, type DraftLine } from "./sale-builder.ts";

const retail: DraftLine = {
  productId: "test-drink", priceMode: "retail", confirmedPriceMode: "retail",
  quantity: { crates: 0, fraction: 0, bottles: 1 }, priceSnapshot: "retail-price", crateSizeSnapshot: 12,
};
const wholesale: DraftLine = {
  productId: "test-drink", priceMode: "wholesale", confirmedPriceMode: "wholesale",
  quantity: { crates: 1, fraction: 0, bottles: 0 }, priceSnapshot: "wholesale-price", crateSizeSnapshot: 12,
};
const draft = (lines: DraftLine[]) => JSON.stringify({ ...emptySaleDraft, step: "drinks", lines });

test("isolated mixed draft reader round-trips both exact lines and their terms, but legacy does not", () => {
  for (const lines of [[retail, wholesale], [wholesale, retail]]) {
    const raw = draft(lines);
    assert.deepEqual(readMixedSaleDraft(raw).lines, lines);
    assert.equal(readSaleDraft(raw), emptySaleDraft);
  }
});

test("legacy and candidate draft readers keep one unconfirmed line pending", () => {
  const old = { ...retail, priceMode: "retail" as const };
  delete old.confirmedPriceMode;
  assert.deepEqual(readSaleDraft(draft([old])).lines, [old]);
  assert.deepEqual(readMixedSaleDraft(draft([old])).lines, [old]);
  for (const lines of [[old, wholesale], [wholesale, old], [old, old]])
    assert.equal(readMixedSaleDraft(draft(lines)), emptySaleDraft);
});

test("candidate rejects ambiguous and unsellable duplicate lines", () => {
  assert.equal(readMixedSaleDraft(draft([retail, retail])), emptySaleDraft);
  const inconsistent = { ...wholesale, priceMode: "retail" as const };
  assert.equal(readMixedSaleDraft(draft([retail, inconsistent])), emptySaleDraft);
  const retailCrate = { ...retail, quantity: wholesale.quantity };
  assert.equal(readMixedSaleDraft(draft([retailCrate, wholesale])), emptySaleDraft);
});
