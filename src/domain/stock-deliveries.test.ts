import assert from "node:assert/strict";
import test from "node:test";
import { positiveWhole, readDeliveryReceipt, reviewDelivery, type DeliveryProduct } from "./stock-deliveries.ts";

const trophy = { id: "a", name: "Trophy", image: null, crateTypeId: "12", crateName: "International Breweries 12",
  bottlesPerCrate: 12, stock: 7, empties: 23, returnable: true } satisfies DeliveryProduct;
const castle = { ...trophy, id: "b", name: "Castle Lite", stock: 93 };
const fish = { ...trophy, id: "c", name: "Flying Fish", crateTypeId: "20", crateName: "International Breweries 20", bottlesPerCrate: 20, empties: 3 };
const entries = [
  { productId: "c", crates: "3", cost: "14840" },
  { productId: "b", crates: "3", cost: "9600" },
  { productId: "a", crates: "20", cost: "8200" },
];

test("one purchase preserves each drink's separate cost and shares only exact matching empties", () => {
  const r = reviewDelivery(entries, [trophy, castle, fish]);
  assert.equal(r.total, 237320);
  assert.equal(r.crates, 26);
  assert.deepEqual(r.items.map(line => line.subtotal), [44520, 28800, 164000]);
  assert.deepEqual(r.lines.map(l => [l.product_id, l.expected_empties, l.expected_stock]), [
    ["a", 23, 7], ["b", 3, 93], ["c", 3, 7],
  ]);
  assert.deepEqual(r.empties.map(e => e.used), [23, 3]);
});

test("does not silently substitute from a different crate type or accept a repeated drink", () => {
  assert.throws(() => reviewDelivery(entries, [{ ...trophy, empties: 22 }, castle, { ...fish, empties: 20 }]), /matching empty crates/);
  assert.throws(() => reviewDelivery([entries[0], entries[0]], [fish]), /once/);
});

test("rejects invalid numbers and unsigned totals", () => {
  for (const input of ["", "0", "3.5", "-1", "1e2", "Infinity", "1,000"]) assert.equal(positiveWhole(input, 1000), null);
  assert.equal(positiveWhole(" 0003 ", 1000), 3);
  assert.throws(() => reviewDelivery([{ ...entries[0], cost: "" }], [fish]), /cost per crate/);
  assert.throws(() => reviewDelivery([{ ...entries[0], crates: "107374183" }], [fish]), /Check the quantity/);
});

test("does not confirm malformed saved purchase totals", () => {
  const receipt = { id: "receipt-id", receivedOn: "2026-12-07", total: 164000,
    lines: [{ productId: trophy.id, name: trophy.name, crates: 20, costPerCrate: 8200, subtotal: 164000 }] };
  assert.deepEqual(readDeliveryReceipt(receipt), receipt);
  assert.equal(readDeliveryReceipt({ ...receipt, total: 163999 }), null);
  assert.equal(readDeliveryReceipt({ ...receipt, lines: [null] }), null);
});


test("an out-of-stock pack can be purchased without using empty crates", () => {
  const pack = { ...trophy, id: "pack", returnable: false, stock: 0, empties: 0 };
  const result = reviewDelivery([{ productId: "pack", crates: "3", cost: "9700" }], [pack]);
  assert.equal(result.total, 29100);
  assert.equal(result.packs, 3);
  assert.equal(result.crates, 0);
  assert.deepEqual(result.empties, []);
  assert.equal(result.lines[0].expects_empties, false);
});

test("half of a 12-pack returnable adds six bottles and exact purchase cost, not a full empty crate", () => {
  const half = { productId: "a", crates: "", loose: 6, cost: "8451" };
  const r = reviewDelivery([half], [{ ...trophy, empties: 0 }]);
  assert.deepEqual(r.empties, []);
  assert.equal(r.lines[0].loose_bottles, 6);
  assert.equal(r.total, 4225.5);
  assert.equal(r.crates, 0);
  assert.equal(r.loose, 6);
  const mixed = reviewDelivery([{ ...half, crates: "1" }], [trophy]);
  assert.equal(mixed.total, 12676.5);
  assert.equal(mixed.empties[0].used, 1);
  assert.throws(() => reviewDelivery([half], [{ ...trophy, returnable: false }]), /Enter/);
  const receipt = { id: "receipt", receivedOn: "2026-12-10", total: r.total,
    lines: [{ productId: "a", name: "Trophy", crates: 0, looseBottles: 6,
      bottlesPerCrate: 12, costPerCrate: 8451, subtotal: 4225.5, returnable: true }] };
  assert.deepEqual(readDeliveryReceipt(receipt), receipt);
  assert.equal(readDeliveryReceipt({ ...receipt, total: 4230 }), null);
});


test("purchase only deducts the matching empty bottles and crates the owner entered", () => {
  const p = { ...trophy, bottleType: "trophy", emptyBottles: 8 };
  const item = { productId: p.id, crates: "0", loose: 6, cost: "8450", outCrates: "1", outBottles: "5" };
  const receipt = reviewDelivery([item], [p]);
  assert.equal(receipt.cratesOut, 1);
  assert.equal(receipt.bottlesOut, 5);
  assert.equal(receipt.lines[0].expected_empty_bottles, 8);
  assert.equal(receipt.total, 4225);
  assert.throws(() => reviewDelivery([item], [{ ...p, emptyBottles: 4 }]), /Not enough matching empty bottles/);
});
