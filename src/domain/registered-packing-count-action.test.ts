import assert from "node:assert/strict";
import test from "node:test";
import { registeredCountActionReceipt, registeredCountCommand } from "./registered-packing-count-action.ts";

const scope = {
  businessId: "a7300000-0000-4000-9000-000000000001",
  crateTypeId: "a7300000-0000-4000-9000-000000000002",
  ownerId: "a7300000-0000-4000-9000-000000000003",
};
const proposal = {
  version: 2, ...scope, requestId: "a7300000-0000-4000-9000-000000000004",
  businessDate: "2026-12-13", totalPhysical: 5, ordinary: 2, packing: 1,
  ordinaryRevision: "7", packingRevision: "3",
};
const enabled = { account: scope.businessId, count: scope.businessId, write: scope.businessId };

test("registered write uses exactly the immutable scoped Count payload", () => {
  const command = registeredCountCommand("save", enabled, scope, { ...proposal, extra: "ignore" });
  assert.deepEqual(command?.save, {
    p_business: scope.businessId, p_request: proposal.requestId, p_type: scope.crateTypeId,
    p_date: "2026-12-13", p_total: 5, p_ordinary: 2, p_ordinary_revision: "7",
    p_packing: 1, p_packing_revision: "3",
  });
  assert.deepEqual(command?.check, { p_business_id: scope.businessId, p_request_id: proposal.requestId });
  assert.equal(Object.hasOwn(command?.pending ?? {}, "extra"), false);
});

test("another owner, route, ordinary pending count, or mismatched toggle is held", () => {
  for (const update of [
    { crateTypeId: proposal.requestId }, { businessId: proposal.requestId },
    { ownerId: proposal.requestId }, { version: 1 }, { packingRevision: 3 }, { totalPhysical: 0 },
  ]) assert.equal(registeredCountCommand("save", enabled, scope, { ...proposal, ...update }), null);
  for (const key of ["account", "count", "write"])
    assert.equal(registeredCountCommand("save", { ...enabled, [key]: proposal.requestId }, scope, proposal), null);
  assert.equal(registeredCountCommand("check", { ...enabled, count: undefined }, scope, proposal), null);
  assert.equal(registeredCountCommand("save", enabled, scope, null), null);
});

test("write pause preserves the exact immutable receipt, not a generic stock result", () => {
  const paused = { ...enabled, write: undefined };
  assert.equal(registeredCountCommand("save", paused, scope, proposal), null);
  const command = registeredCountCommand("check", paused, scope, proposal);
  assert.ok(command);
  const exact = {
    status: "recorded", businessId: scope.businessId, crateTypeId: scope.crateTypeId,
    requestId: proposal.requestId, businessDate: proposal.businessDate, previous: 2, quantity: 4,
    totalPhysical: 5, reservedPacking: 1,
  };
  assert.deepEqual(registeredCountActionReceipt({ ...exact, extra: "private" }, command.pending), exact);
  for (const patch of [
    { reservedPacking: undefined }, { totalPhysical: undefined }, { status: "closed" },
    { requestId: scope.crateTypeId }, { businessDate: "2026-12-14" }, { crateTypeId: scope.ownerId },
  ]) assert.equal(registeredCountActionReceipt({ ...exact, ...patch }, command.pending), null);
});
