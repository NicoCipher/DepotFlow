import assert from "node:assert/strict";
import test from "node:test";
import { createPrivateAlertRehearsal, fixtureAcceptsEndpoint } from "../../validation/phone_alerts_v1/private-delivery-rehearsal.mjs";

function uid(number: number) {
  return "70000000-0000-4000-8000-" + String(number).padStart(12, "0");
}
const A = { ownerId: uid(1), depotId: uid(2) };
const B = { ownerId: uid(3), depotId: uid(4) };
const DEVICE = uid(5);
const OTHER_DEVICE = uid(6);
const endpoint = "https://fcm.googleapis.com/fcm/send/FIXTURE_DEVICE_00001";
const otherEndpoint = "https://fcm.googleapis.com/fcm/send/FIXTURE_DEVICE_00002";
const intent = (expectedVersion = 0) => ({ actorId: A.ownerId, scope: A, deviceId: DEVICE, expectedVersion });
const event = (revision = 1, previous: unknown = 21, current: unknown = 20) => ({
  depotId: A.depotId, drinkId: uid(8), revision, previous, current, crateSize: 20, returnable: true,
});

function fixture(overrides: Partial<Parameters<typeof createPrivateAlertRehearsal>[0]> = {}) {
  let active = true;
  const calls: string[] = [];
  const controller = createPrivateAlertRehearsal({
    ready: true,
    mode: "simulation",
    isActiveOwner: (scope) => active &&
      ((scope.ownerId === A.ownerId && scope.depotId === A.depotId) ||
       (scope.ownerId === B.ownerId && scope.depotId === B.depotId)),
    verifiesCommittedStock: () => true,
    encryptNotice: async (notice) => {
      assert.deepEqual(notice, { title: "DepotFlow", body: "Open DepotFlow to see what needs attention." });
      calls.push("encrypt");
      return "opaque-fixture-ciphertext";
    },
    mockSend: async (url, bytes, policy) => {
      assert.ok(fixtureAcceptsEndpoint(url));
      assert.equal(bytes, "opaque-fixture-ciphertext");
      assert.deepEqual(policy, { redirect: "error", maxRequests: 1 });
      calls.push("send");
      return true;
    },
    ...overrides,
  });
  return { controller, calls, revokeMembership: () => { active = false; } };
}

test("default inactive won't touch owner, stock verification, encryption or transport", async () => {
  const never = () => assert.fail("inactive rehearsal used an adapter");
  for (const flags of [{ ready: undefined }, { mode: undefined }]) {
    const { controller } = fixture({
      ...flags, isActiveOwner: never, verifiesCommittedStock: never, encryptNotice: never, mockSend: never,
    });
    assert.deepEqual(controller.enable(intent(), endpoint), { status: "off" });
    assert.deepEqual(controller.disable(intent()), { status: "off" });
    assert.deepEqual(controller.captureCommittedStock(event()), { status: "off" });
    assert.deepEqual(await controller.dispatchOne(), { status: "off" });
  }
});

test("only the narrow canonical HTTPS fixture endpoint is accepted, with no redirect allowance", () => {
  assert.equal(fixtureAcceptsEndpoint(endpoint), true);
  for (const hostile of [
    "http://fcm.googleapis.com/fcm/send/FIXTURE_DEVICE_00001",
    "https://fcm.googleapis.com.evil.test/fcm/send/FIXTURE_DEVICE_00001",
    "https://fcm.googleapis.com:443/fcm/send/FIXTURE_DEVICE_00001",
    "https://fcm.googleapis.com:8443/fcm/send/FIXTURE_DEVICE_00001",
    "https://fcm.googleapis.com@169.254.169.254/fcm/send/FIXTURE_DEVICE_00001",
    "https://127.0.0.1/fcm/send/FIXTURE_DEVICE_00001",
    endpoint + "?extra=not-allowed", endpoint + "#fragment", endpoint + "\n",
    endpoint + "%2F", endpoint + "x".repeat(500), " " + endpoint,
  ]) assert.equal(fixtureAcceptsEndpoint(hostile), false);
  assert.equal(fixtureAcceptsEndpoint(null), false);
});

test("owner and depot are exact, and an already bound device or endpoint cannot be reassigned", () => {
  const { controller, revokeMembership } = fixture();
  assert.equal(controller.enable({ ...intent(), actorId: B.ownerId }, endpoint).status, "denied");
  assert.equal(controller.enable({ ...intent(), scope: { ...A, depotId: B.depotId } }, endpoint).status, "denied");
  assert.deepEqual(controller.enable(intent(), endpoint), { status: "enabled", version: 1 });
  assert.equal(controller.enable({ ...intent(), deviceId: OTHER_DEVICE }, endpoint).status, "device-already-bound");
  assert.equal(controller.enable({ actorId: B.ownerId, scope: B, deviceId: DEVICE, expectedVersion: 1 }, otherEndpoint).status,
    "device-already-bound");
  assert.equal(controller.disable({ actorId: B.ownerId, scope: B, deviceId: DEVICE, expectedVersion: 1 }).status,
    "not-owned");
  revokeMembership();
  assert.equal(controller.disable(intent(1)).status, "denied");
});

test("an old enable cannot resurrect an opted-out device", async () => {
  const { controller, calls } = fixture();
  assert.equal(controller.enable(intent(), endpoint).status, "enabled");
  assert.equal(controller.captureCommittedStock(event()).status, "queued");
  assert.deepEqual(controller.disable(intent(1)), { status: "off", version: 2 });
  assert.equal(controller.enable(intent(), endpoint).status, "stale-device");
  assert.equal((await controller.dispatchOne()).status, "cancelled-before-send");
  assert.deepEqual(calls, []);
});

test("one measured crossing queues once per episode for exact depot; verified recovery re-arms", async () => {
  const { controller, calls } = fixture();
  controller.enable(intent(), endpoint);
  controller.enable({ actorId: B.ownerId, scope: B, deviceId: OTHER_DEVICE, expectedVersion: 0 }, otherEndpoint);
  assert.deepEqual(controller.captureCommittedStock(event()), { status: "queued", queued: 1 });
  assert.equal(controller.captureCommittedStock(event()).status, "stock-unverified");
  assert.equal(controller.captureCommittedStock(event(2, 20, 8)).status, "no-crossing");
  assert.equal(controller.captureCommittedStock(event(3, null, 0)).status, "stock-unverified");
  assert.equal((await controller.dispatchOne()).status, "acknowledged");
  assert.equal((await controller.dispatchOne()).status, "no-work");
  // Unknown recovery and low-to-low changes do not re-arm.
  assert.equal(controller.captureCommittedStock(event(4, 8, null)).status, "stock-unverified");
  assert.equal(controller.captureCommittedStock(event(5, 8, 4)).status, "no-crossing");
  assert.equal(controller.captureCommittedStock(event(6, 4, 22)).status, "no-crossing");
  assert.equal(controller.captureCommittedStock(event(7, 22, 0)).status, "queued");
  assert.equal((await controller.dispatchOne()).status, "acknowledged");
  assert.deepEqual(calls, ["encrypt", "send", "encrypt", "send"]);
});

test("active membership and verified recovery are rechecked before reserving encryption", async () => {
  for (const invalidate of ["owner", "recovery"]) {
    const { controller, calls, revokeMembership } = fixture();
    controller.enable(intent(), endpoint);
    controller.captureCommittedStock(event());
    if (invalidate === "owner") revokeMembership();
    else controller.captureCommittedStock(event(2, 20, 22));
    assert.equal((await controller.dispatchOne()).status, "cancelled-before-send");
    assert.deepEqual(calls, []);
  }
});

test("mid-encryption opt-out or membership loss stops the reserved mock send", async () => {
  for (const reason of ["opt-out", "membership"]) {
    let releaseEncryption: (value: string) => void = () => {};
    const wait = new Promise<string>(resolve => { releaseEncryption = resolve; });
    let encrypted = 0;
    const { controller, calls, revokeMembership } = fixture({
      encryptNotice: async () => { encrypted += 1; return wait; },
    });
    controller.enable(intent(), endpoint);
    controller.captureCommittedStock(event());
    const outstanding = controller.dispatchOne();
    assert.equal(encrypted, 1);
    assert.equal((await controller.dispatchOne()).status, "busy");
    if (reason === "opt-out") assert.equal(controller.disable(intent(1)).status, "off");
    else revokeMembership();
    releaseEncryption("opaque-fixture-ciphertext");
    assert.equal((await outstanding).status, "cancelled-before-send");
    assert.equal((await controller.dispatchOne()).status, "no-work");
    assert.deepEqual(calls, []);
  }
});

test("an ambiguous send never reuses its claim; opt-out cannot recall an already attempted send", async () => {
  let attempts = 0;
  let rejectSend: () => void = () => {};
  const waiting = new Promise<boolean>((_, reject) => {
    rejectSend = () => reject(new Error("fixture lost reply"));
  });
  const { controller } = fixture({
    mockSend: async () => { attempts += 1; return waiting; },
  });
  controller.enable(intent(), endpoint);
  controller.captureCommittedStock(event());
  const result = controller.dispatchOne();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(controller.disable(intent(1)).status, "off");
  rejectSend();
  assert.deepEqual(await result, { status: "uncertain" });
  assert.equal((await controller.dispatchOne()).status, "no-work");
  assert.equal(attempts, 1);
});


test("the fixture bounds its distinct devices and processes at most one attempt per call", async () => {
  const { controller, calls } = fixture();
  for (let n = 1; n <= 9; n++) {
    const request = { ...intent(), deviceId: uid(60 + n) };
    assert.equal(
      controller.enable(request, endpoint + "_" + n).status,
      n <= 8 ? "enabled" : "fixture-capacity",
    );
  }
  assert.deepEqual(controller.captureCommittedStock(event()), { status: "queued", queued: 8 });
  assert.deepEqual(await controller.dispatchOne(), { status: "acknowledged" });
  assert.deepEqual(calls, ["encrypt", "send"]);
});

test("a proposed stock event cannot queue without independent committed evidence", async () => {
  const { controller, calls } = fixture({ verifiesCommittedStock: () => false });
  controller.enable(intent(), endpoint);
  assert.equal(controller.captureCommittedStock(event()).status, "stock-unverified");
  assert.equal((await controller.dispatchOne()).status, "no-work");
  assert.deepEqual(calls, []);
});
