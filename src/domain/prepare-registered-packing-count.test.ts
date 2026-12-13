import assert from "node:assert/strict";
import test from "node:test";
import { prepareRegisteredPackingCount as prepare } from "./prepare-registered-packing-count.ts";

const review = {
  businessId: "a7300000-0000-4000-9000-000000000001",
  crateTypeId: "a7300000-0000-4000-9000-000000000002",
  businessDate: "2026-12-13", ordinary: 4, packing: 2,
  ordinaryRevision: "17", packingRevision: "8",
};
const owner = "a7300000-0000-4000-9000-000000000003";
const request = "a7300000-0000-4000-9000-000000000004";

test("review freezes one explicit total, both revisions and the existing reserve", () => {
  assert.deepEqual(prepare(review, owner, " 6 ", request), {
    kind: "ready", ordinary: 4, pending: { ...review, ownerId: owner, requestId: request, version: 2, totalPhysical: 6 },
  });
  assert.deepEqual(prepare(review, owner, "2", request), {
    kind: "ready", ordinary: 0, pending: { ...review, ownerId: owner, requestId: request, version: 2, totalPhysical: 2 },
  });
});

test("blank, fractional and overflowing input never become a Count", () => {
  for (const input of ["", " ", "1.5", "1e2", "-1", "10,000", "2147483648", "1 2"])
    assert.equal(prepare(review, owner, input, request).kind, "invalid", JSON.stringify(input));
  assert.equal(prepare(review, owner, "0", request).kind, "review_packing");
  assert.equal(prepare({ ...review, packing: 0 }, owner, "0", request).kind, "ready");
  assert.equal(prepare({ ...review, businessDate: "2026-02-31" }, owner, "3", request).kind, "invalid");
  assert.equal(prepare(review, "unknown", "3", request).kind, "invalid");
});
