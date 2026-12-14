import { checkDepotCrateCountReceipt, submitReviewedDepotCrateCount } from "./depot-crate-count-submit.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { reserveDepotCrateCount, acknowledgeDepotCrateCount, closeReviewedDepotCrateCount } from "./depot-crate-count-session.ts";
import { depotCrateCountStorageKey } from "./depot-crate-count-recovery.ts";

const depotId = "45300000-0000-4000-8000-111111111111";
const ownerId = "45300000-0000-4000-8000-222222222222";
const scope = { depotId, ownerId };
const first = { ...scope, version: 1 as const, requestId: "45300000-0000-4000-8000-333333333333",
  crateTypeId: "45300000-0000-4000-8000-444444444444", expectedQuantity: 8,
  quantity: 0, businessDate: "2026-12-13" };
const later = { ...first, requestId: "45300000-0000-4000-8000-555555555555", quantity: 3 };
const receipt = { businessId: depotId, requestId: first.requestId, crateTypeId: first.crateTypeId,
  status: "recorded", previous: 8, quantity: 0, businessDate: first.businessDate };

function fixture() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  let queue = Promise.resolve();
  const locks = { request: (_key: string, _options: unknown, run: () => void) => {
    const next = queue.then(run);
    queue = next.catch(() => {});
    return next;
  }} as Pick<LockManager, "request">;
  return { storage, locks };
}

test("racing tabs reserve just once; reload and same request cannot replay", async () => {
  const { storage, locks } = fixture();
  const outcomes = await Promise.all([reserveDepotCrateCount(storage, locks, scope, first),
    reserveDepotCrateCount(storage, locks, scope, later)]);
  assert.deepEqual(outcomes, [{ kind: "reserved", count: first }, { kind: "held", count: first }]);
  assert.deepEqual(await reserveDepotCrateCount(storage, locks, scope, first), { kind: "held", count: first });
});

test("no lock, invalid storage, and unpersisted markers fail closed", async () => {
  const { storage, locks } = fixture();
  assert.equal((await reserveDepotCrateCount(storage, undefined, scope, first)).kind, "blocked");
  assert.equal((await reserveDepotCrateCount({ ...storage, setItem() {} }, locks, scope, first)).kind, "blocked");
  assert.equal((await reserveDepotCrateCount({ ...storage, setItem() { throw Error("quota"); } },
    locks, scope, first)).kind, "blocked");
  const key = depotCrateCountStorageKey(scope)!;
  storage.setItem(key, "partial");
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, first)).kind, "blocked");
  assert.equal(storage.getItem(key), "partial");
});

test("unknown or wrong receipts cannot clear the marker; stale acknowledgment cannot clear a newer one", async () => {
  const { storage, locks } = fixture();
  await reserveDepotCrateCount(storage, locks, scope, first);
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, { status: "unresolved" }), false);
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, { ...receipt, quantity: 1 }), false);
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, receipt), true);
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, later)).kind, "reserved");
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, receipt), false);
  assert.deepEqual(await reserveDepotCrateCount(storage, locks, scope, first), { kind: "held", count: later });
});

test("a lost response can only be recovered through the original receipt, never by re-submitting", async () => {
  const { storage, locks } = fixture();
  const writes: Record<string, unknown>[] = [];
  let checks = 0;
  const rpc = {
    async write(args: Record<string, unknown>) {
      writes.push(args);
      throw new Error("Response lost");
    },
    async lookup(args: Record<string, unknown>) {
      checks++;
      assert.deepEqual(args, { p_business_id: depotId, p_request_id: first.requestId });
      return receipt;
    },
  };
  assert.deepEqual(await submitReviewedDepotCrateCount(storage, locks, scope, first, rpc),
    { kind: "awaiting_receipt" });
  assert.deepEqual(await submitReviewedDepotCrateCount(storage, locks, scope, later, rpc),
    { kind: "held", count: first });
  assert.deepEqual(writes, [{ p_business_id: depotId, p_request_id: first.requestId,
    p_crate_type_id: first.crateTypeId, p_quantity: 0, p_expected_quantity: 8,
    p_business_date: "2026-12-13" }]);
  assert.equal(checks, 0);
  assert.deepEqual(await checkDepotCrateCountReceipt(rpc.lookup, first), { kind: "recorded", receipt });
  assert.equal(checks, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(await reserveDepotCrateCount(storage, locks, scope, later), { kind: "held", count: first });
});

test("a successful write reply alone cannot prove the exact dated count", async () => {
  const { storage, locks } = fixture();
  const result = await submitReviewedDepotCrateCount(storage, locks, scope, first, {
    write: async () => receipt,
    lookup: async () => ({ ...receipt, businessDate: "2026-12-12" }),
  });
  assert.deepEqual(result, { kind: "awaiting_receipt" });
  assert.deepEqual(await reserveDepotCrateCount(storage, locks, scope, later), { kind: "held", count: first });
});

test("only a matching terminal close can clear the pending marker", async () => {
  const { storage, locks } = fixture();
  await reserveDepotCrateCount(storage, locks, scope, first);
  const closed = { status: "closed", businessId: depotId, requestId: first.requestId };
  const other = { ...closed, requestId: later.requestId };
  assert.deepEqual(await closeReviewedDepotCrateCount(storage, locks, scope, first, async () => other),
    { kind: "unresolved" });
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, other), false);
  const calls: unknown[] = [];
  const close = async (args: unknown) => { calls.push(args); return closed; };
  assert.deepEqual(await closeReviewedDepotCrateCount(storage, locks, scope, later, close),
    { kind: "blocked" });
  assert.deepEqual(await closeReviewedDepotCrateCount(storage, locks, scope, first, close),
    { kind: "closed", receipt: closed });
  assert.deepEqual(calls, [{ p_business_id: depotId, p_request_id: first.requestId }]);
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, later)).kind, "held");
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, closed), true);
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, later)).kind, "reserved");
  assert.equal(await acknowledgeDepotCrateCount(storage, locks, scope, first, closed), false);
});

test("cancel never discards a count that actually posted; lost cancellation reply keeps recovery", async () => {
  const { storage, locks } = fixture();
  await reserveDepotCrateCount(storage, locks, scope, first);
  assert.deepEqual(await closeReviewedDepotCrateCount(storage, locks, scope, first, async () => { throw Error("Lost"); }),
    { kind: "unresolved" });
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, later)).kind, "held");
  assert.deepEqual(await closeReviewedDepotCrateCount(storage, locks, scope, first, async () => receipt),
    { kind: "recorded", receipt });
  assert.equal((await reserveDepotCrateCount(storage, locks, scope, later)).kind, "held");
});
