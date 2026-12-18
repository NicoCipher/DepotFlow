import { test } from "node:test";
import assert from "node:assert/strict";
import { findMixedCartLine, mixedCartLineRef, putMixedCartLine, removeMixedCartLine } from "./mixed-sale-cart.ts";
import type { DraftLine, SaleProduct } from "./sale-builder.ts";
import type { SaleSellingMode } from "./sale-pricing-choice.ts";

const product = {
  id: "drink", name: "33", bottles_per_crate: 12, available: 40,
  full_crate_price: 8_000, half_crate_price: 4_000,
  quarter_crate_price: 2_000, bottle_price: 500,
} as SaleProduct;
const line = (mode: SaleSellingMode, count = 1): DraftLine => ({
  productId: product.id, priceMode: mode, confirmedPriceMode: mode,
  quantity: { crates: mode === "wholesale" ? count : 0, fraction: 0, bottles: mode === "retail" ? count : 0 },
});
const validate = (_: SaleProduct, q: DraftLine["quantity"]) => ({
  totalBottles: q.crates * 12 + q.bottles, lineTotal: q.crates * 8_000 + q.bottles * 500,
});
const add = (lines: DraftLine[], mode: SaleSellingMode, count = 1) => putMixedCartLine(lines, line(mode, count), product, validate);
const mixed = () => add(add([], "retail"), "wholesale");

test("bottle and crate keep separate positions and terms in either insertion order", () => {
  for (const lines of [mixed(), add(add([], "wholesale"), "retail")]) {
    const retail = findMixedCartLine(lines, { productId: product.id, mode: "retail" });
    const wholesale = findMixedCartLine(lines, { productId: product.id, mode: "wholesale" });
    assert.equal(retail.quantity.bottles, 1);
    assert.equal(wholesale.quantity.crates, 1);
    assert.notDeepEqual(retail.priceSnapshot, wholesale.priceSnapshot);
  }
});

test("editing or removing one price leaves the other unchanged", () => {
  const before = mixed();
  const changed = putMixedCartLine(before, line("retail", 2), product, validate, mixedCartLineRef(before[0]));
  assert.equal(changed[0].quantity.bottles, 2);
  assert.equal(changed[1], before[1]);
  assert.deepEqual(removeMixedCartLine(changed, mixedCartLineRef(changed[0])), [before[1]]);
  assert.throws(() => removeMixedCartLine([before[1]], mixedCartLineRef(before[0])), /has changed/);
});

test("switching an active editor cannot overwrite the other price or insert a second same-mode line", () => {
  const before = mixed();
  assert.throws(() => putMixedCartLine(before, line("wholesale", 2), product, validate, mixedCartLineRef(before[0])), /separately/);
  assert.throws(() => add(before, "retail"), /existing pricing line/);
  assert.throws(() => findMixedCartLine([before[0], before[0]], mixedCartLineRef(before[0])), /duplicate/);
});

test("old inferred mode is not trusted or overwritten; explicitly confirming it preserves the saved terms", () => {
  const old = { ...mixed()[0], confirmedPriceMode: undefined };
  const ref = mixedCartLineRef(old);
  assert.equal(ref.mode, "unconfirmed");
  assert.throws(() => add([old], "wholesale"), /Confirm the existing/);
  assert.throws(() => putMixedCartLine([old], line("retail", 2), product, validate, ref), /saved quantity/);
  const [confirmed] = putMixedCartLine([old], line("retail"), product, validate, ref);
  assert.equal(confirmed.confirmedPriceMode, "retail");
  assert.equal(confirmed.priceSnapshot, old.priceSnapshot);
  assert.throws(() => putMixedCartLine([old, mixed()[1]], line("retail"), product, validate, ref), /has changed/);
});
