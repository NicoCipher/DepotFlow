import assert from "node:assert/strict";
import { test } from "node:test";
import { clearConfirmedPackingService, packingServicePendingKey, parsePendingPackingService, readPackingServiceCapability, readPackingServiceStatus, reservePackingService } from "./packing-service-pending.ts";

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

test("check confirms only the exact committed operation and never guesses on unknown", () => {
  const pending = parsePendingPackingService(refund)!;
  const receipt = { state: "owner_recorded", returnId: refund.returnId, payoutId: refund.requestId, amount: refund.amount, method: refund.method };
  assert.equal(readPackingServiceStatus(scope, pending, { status: "recorded", receipt }), "recorded");
  assert.equal(readPackingServiceStatus(scope, pending, { status: "unknown", receipt }), "unknown");
  assert.equal(readPackingServiceStatus(scope, pending, { status: "recorded", receipt: { ...receipt, payoutId: id(99) } }), "unknown");
  const returned = { kind: "return" as const, requestId: id(11), crateTypeId: id(12), outstanding: 1 };
  const returnReceipt = { requestId: returned.requestId, crateTypeId: returned.crateTypeId, saleId: scope.saleId, returned: 1, stillOwed: 0 };
  assert.equal(readPackingServiceStatus(scope, returned, { status: "recorded", receipt: returnReceipt }), "recorded");
  assert.equal(readPackingServiceStatus(scope, returned, { status: "recorded", receipt: { ...returnReceipt, saleId: id(99) } }), "unknown");
});

test("reserve refuses an unresolved entry and clear cannot erase a different request", () => {
  const map = new Map<string,string>();
  const storage = {
    getItem: (k:string) => map.get(k) ?? null,
    setItem: (k:string,v:string) => { map.set(k,v); },
    removeItem: (k:string) => { map.delete(k); },
  };
  const key = packingServicePendingKey(scope)!;
  assert.equal(reservePackingService(storage, key, { ...refund, ref: "not retained" }), "reserved");
  const raw = storage.getItem(key)!;
  assert.deepEqual(JSON.parse(raw), refund);
  assert.equal(reservePackingService(storage, key, { ...refund, requestId: id(19) }), "already-pending");
  assert.equal(clearConfirmedPackingService(storage, key, "earlier entry"), false);
  assert.equal(storage.getItem(key), raw);
  assert.equal(clearConfirmedPackingService(storage, key, raw), true);
  assert.equal(storage.getItem(key), null);
});

test("no recoverable local record means no new save", () => {
  const key = packingServicePendingKey(scope)!;
  const denied = { getItem: () => { throw Error("blocked"); }, setItem: () => {}, removeItem: () => {} };
  const noPersistence = { ...denied, getItem: () => null };
  assert.equal(reservePackingService(denied, key, refund), "unavailable");
  assert.equal(reservePackingService(noPersistence, key, refund), "unavailable");
});

test("presentation gates require explicit booleans and can be enabled independently", () => {
  assert.deepEqual(readPackingServiceCapability({ returns: true, refunds: false }), { returns: true, refunds: false });
  assert.deepEqual(readPackingServiceCapability({ returns: false, refunds: true }), { returns: false, refunds: true });
  for (const v of [null, [], {}, true, { returns: true }, { returns: "false", refunds: true }]) {
    assert.equal(readPackingServiceCapability(v), null);
  }
});

test("only terminal evidence for this exact pending request can close it", () => {
  const request = parsePendingPackingService(refund)!;
  assert.equal(readPackingServiceStatus(scope, request, { status: "closed", requestId: request.requestId }), "closed");
  assert.equal(readPackingServiceStatus(scope, request, { status: "closed", requestId: id(36) }), "unknown");
  assert.equal(readPackingServiceStatus(scope, request, { status: "closed" }), "unknown");
});
