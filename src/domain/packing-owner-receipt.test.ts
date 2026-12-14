import assert from "node:assert/strict";
import test from "node:test";
import { readRegisteredPackingReceipt } from "./packing-owner-receipt.ts";

const saleId = "a7300000-0000-4000-9000-000000000007";
const crateTypeId = "a7300000-0000-4000-9000-000000000011";
const ordinary = { status: "ordinary", saleId };
const withDeposit = { status: "packing", saleId, packing: [
  { crateTypeId, name: "NB carry crate", quantity: 2, depositPerCrate: 500, depositTotal: 1000 },
], packingDeposit: { amount: 1000, termsRevision: 1, method: "transfer" } };

test("distinguishes ordinary receipts from a failed or mismatched read", () => {
  assert.deepEqual(readRegisteredPackingReceipt(ordinary, saleId), { items: [], deposit: null });
  assert.equal(readRegisteredPackingReceipt(ordinary, crateTypeId), null);
  assert.equal(readRegisteredPackingReceipt({ ...ordinary, packing: [] }, saleId), null);
  assert.equal(readRegisteredPackingReceipt({ status: "packing", saleId, packing: [], packingDeposit: null }, saleId), null);
});
test("preserves the original crate deposit separately and refuses mismatched evidence", () => {
  const receipt = readRegisteredPackingReceipt(withDeposit, saleId);
  assert.deepEqual(receipt?.items, [{ id: crateTypeId, name: "NB carry crate", quantity: 2 }]);
  assert.equal(receipt?.deposit?.amount, 1000);
  assert.equal(readRegisteredPackingReceipt({ ...withDeposit, packingDeposit: { ...withDeposit.packingDeposit, amount: 900 } }, saleId), null);
  assert.equal(readRegisteredPackingReceipt({ ...withDeposit, packingDeposit: null }, saleId), null);
});
