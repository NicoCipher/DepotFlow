import assert from "node:assert/strict";
import { test } from "node:test";
import {
  businessReceivingSaveError, keepBusinessReceivingUncertainty, receivingPreview,
  receivingSaveError, unconfirmedBusinessReceiving,
} from "./receiving.ts";
test("receiving handles changed empties and ambiguous saves without leaking database text", () => {
  assert.match(receivingSaveError("22023", "Not enough empty crates of this type.").message, /not enough matching empty crates/i);
  assert.equal(receivingSaveError("22023", "Stock or product details changed. Review again.").retryable, false);
  assert.equal(receivingSaveError("42501").retryable, false);
  assert.equal(receivingSaveError("PGRST000", "private.stock_receipts failure").retryable, true);
  assert.doesNotMatch(receivingSaveError("22023", "private.stock_receipts failure").message, /private|stock_receipts/);
});
const snapshot = {
  stock: 5,
  empties: 10,
  bottlesPerCrate: 12,
  crateType: "exact-type",
  crateTypeId: "50000000-0000-4000-8000-000000000001",
};
test("receiving adds crates to existing bottles and removes exactly that many empty crates", () => {
  assert.deepEqual(receivingPreview("2", snapshot), {
    ...snapshot,
    crates: 2,
    stockAfter: 29,
    emptiesAfter: 8,
  });
  assert.equal(
    receivingPreview("2", { ...snapshot, bottlesPerCrate: 24 }).stockAfter,
    53,
  );
  assert.equal(receivingPreview("10", snapshot).emptiesAfter, 0);
});
test("insufficient exact-type empties are rejected", () => {
  assert.throws(() => receivingPreview("11", snapshot), /Not enough/);
  assert.throws(
    () => receivingPreview("1", { ...snapshot, empties: 0 }),
    /Not enough/,
  );
});
test("zero, negative, fractional and invalid crates are rejected", () => {
  for (const raw of [
    "0",
    "-1",
    "1.5",
    "1e2",
    "",
    "NaN",
    "Infinity",
    "2147483648",
  ])
    assert.throws(() => receivingPreview(raw, snapshot));
});
test("overflow and corrupt counts cannot become a review", () => {
  assert.throws(
    () => receivingPreview("1", { ...snapshot, stock: 2147483647 }),
    /limit/,
  );
  assert.throws(() => receivingPreview("1", { ...snapshot, stock: -1 }));
  assert.throws(() =>
    receivingPreview("1", { ...snapshot, bottlesPerCrate: 0 }),
  );
});

test("removed drink receiving is a definite rejection, not a retryable network failure", () => {
  const result = receivingSaveError("22023", "This drink was removed from the shop; restore it before receiving stock");
  assert.equal(result.retryable, false);
  assert.match(result.message, /Restore it before receiving/);
});

test("tenant receiving permits a fresh review only for exact known rollbacks", () => {
  for (const message of [
    "Stock or empty crate counts changed. Review again.",
    "Empty crate stock changed. Review again.",
    "Product stock changed. Review again.",
    "Drink or exact crate details changed. Review again.",
    "Not enough empty crates of this exact type",
    "That would exceed the stock limit",
  ]) {
    assert.equal(businessReceivingSaveError("22023", message).outcome, "rejected");
  }
  for (const message of [
    "This receiving request was already used",
    "This request ID was already used for a stock count",
    "private.business_receiving_requests",
    "constructor",
  ]) {
    const result = businessReceivingSaveError("22023", message);
    assert.equal(result.outcome, "unconfirmed");
    assert.doesNotMatch(result.message, /private|requests|constructor/);
  }
  assert.equal(businessReceivingSaveError("42501").outcome, "unconfirmed");
  assert.deepEqual(businessReceivingSaveError("401"), unconfirmedBusinessReceiving(true));
});

test("the open receiving review remains locked after an earlier unconfirmed save", () => {
  const previous = unconfirmedBusinessReceiving();
  const rejected = businessReceivingSaveError("22023", "Stock or empty crate counts changed. Review again.");
  assert.equal(keepBusinessReceivingUncertainty(previous, rejected).outcome, "unconfirmed");
  const authenticatedRetry = unconfirmedBusinessReceiving(true);
  assert.deepEqual(keepBusinessReceivingUncertainty(previous, authenticatedRetry), authenticatedRetry);
  const success = { outcome: "saved", message: "Stock received successfully.", stockAfter: 43, emptiesAfter: 0 } as const;
  assert.deepEqual(keepBusinessReceivingUncertainty(previous, success), success);
});
