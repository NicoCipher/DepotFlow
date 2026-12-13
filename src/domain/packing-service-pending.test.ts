import assert from "node:assert/strict";
import { test } from "node:test";
import { packingServicePendingKey, parsePendingPackingService } from "./packing-service-pending.ts";

const id = (ending: number) => `abcd0000-0000-4000-9000-${String(ending).padStart(12, "0")}`;
const scope = { actorId: id(1), businessId: id(2), customerId: id(3), saleId: id(4) };
const refund = { kind: "refund", requestId: id(5), returnId: id(6), amount: 1500, method: "transfer" };

test("a new login, depot, customer or sale never finds the previous pending entry", () => {
  const key = packingServicePendingKey(scope);
  assert.ok(key);
  for (const field of Object.keys(scope)) {
    assert.notEqual(packingServicePendingKey({ ...scope, [field]: id(9) }), key);
  }
  assert.equal(packingServicePendingKey({ ...scope, saleId: scope.saleId.toUpperCase() }), key);
  assert.equal(packingServicePendingKey({ ...scope, saleId: "not-an-id" }), null);
});

test("pending refund serializes no bank reference or arbitrary client fields", () => {
  const sanitized = parsePendingPackingService({
    ...refund, transferReference: "PRIVATE", bankAccount: "PRIVATE", sensitive: { receipt: true },
  });
  assert.deepEqual(sanitized, refund);
  assert.equal(JSON.stringify(sanitized).includes("PRIVATE"), false);
});

test("invalid scope payloads and quantities do not become a pending recovery request", () => {
  for (const amount of [0, -1, "1500", 1.1, Infinity, 2147483648]) {
    assert.equal(parsePendingPackingService({ ...refund, amount }), null);
  }
  assert.equal(parsePendingPackingService({ ...refund, method: "pos" }), null);
  assert.equal(parsePendingPackingService({ ...refund, requestId: "wrong" }), null);
  const returned = { kind: "return", requestId: id(8), crateTypeId: id(9), outstanding: 2 };
  assert.deepEqual(parsePendingPackingService(returned), returned);
  assert.equal(parsePendingPackingService({ ...returned, outstanding: 0 }), null);
});
