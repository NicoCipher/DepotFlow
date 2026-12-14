import assert from "node:assert/strict";
import { createECDH, generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import test from "node:test";
import ece from "http_ece";
import { createPushTransport } from "./web-push-transport.mjs";
import { createIsolatedPilotDispatch } from "./isolated-pilot.mjs";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/fixture-not-an-actual-token";
const GENERIC = { title: "DepotFlow", body: "Open DepotFlow to see what needs attention.", path: "/businesses" };

const browser = createECDH("prime256v1");
browser.generateKeys();
const auth = randomBytes(16);
const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const jwk = pair.privateKey.export({ format: "jwk" });
const vapid = {
  subject: "mailto:depotflow-fixture@example.invalid",
  publicKey: Buffer.concat([Buffer.of(4), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url"),
  privateKey: jwk.d,
};

function rehearsal(options = {}) {
  const row = {
    workId: randomUUID(), ownerId: randomUUID(), depotId: randomUUID(), deviceId: randomUUID(), episodeId: randomUUID(),
    authorityRevision: 1, consentRevision: 1, bindingRevision: 1,
    endpoint: ENDPOINT, keys: { p256dh: browser.getPublicKey("base64url"), auth: auth.toString("base64url") },
    ...options.row,
  };
  const state = { consumed: false, reads: 0, permits: 0, requests: [], discarded: 0, active: true };
  const adapter = {
    enabled: true,
    readPending: async (id) => {
      state.reads++;
      return id === row.workId && !state.consumed && state.active ? { ...row, keys: { ...row.keys } } : null;
    },
    loadVapid: async () => vapid,
    consumeIfCurrent: async (fence) => {
      state.permits++;
      if (state.consumed || !state.active || Object.entries(fence).some(([key, value]) => row[key] !== value)) return false;
      state.consumed = true;
      return true;
    },
    request: (requestOptions, callback) => {
      const req = new EventEmitter();
      req.end = body => {
        state.requests.push({ options: requestOptions, body });
        queueMicrotask(() => {
          if (options.result === "throw") {
            req.emit("error", new Error("fixture reply interrupted; private material not returned"));
            return;
          }
          const response = new EventEmitter();
          response.statusCode = options.result ?? 201;
          response.headers = { location: "https://redirect.example.invalid/" };
          response.destroy = () => { state.discarded++; };
          callback(response);
        });
      };
      return req;
    },
    ...options.adapter,
  };
  return { row, state, adapter, dispatch: createPushTransport(adapter) };
}

test("disabled by default, and a truthy flag never calls store or transport", async () => {
  for (const enabled of [undefined, false, 1, "true"]) {
    const { row, state, dispatch } = rehearsal({ adapter: { enabled } });
    assert.deepEqual(await dispatch(row.workId), { status: "disabled" });
    assert.equal(state.reads, 0);
    assert.equal(state.requests.length, 0);
  }
});

test("actual encrypted bytes decode independently, and VAPID verifies ES256, audience and expiry", async () => {
  const { row, state, dispatch } = rehearsal();
  assert.deepEqual(await dispatch(row.workId, { body: "cannot override", path: "/other" }), { status: "accepted" });
  assert.equal(state.requests.length, 1);
  assert.equal(state.discarded, 1);
  const { options, body } = state.requests[0];
  assert.equal(options.protocol, "https:");
  assert.equal(options.hostname, "fcm.googleapis.com");
  assert.equal(options.servername, "fcm.googleapis.com");
  assert.equal(options.port, 443);
  assert.equal(options.method, "POST");
  assert.equal(options.path, "/fcm/send/fixture-not-an-actual-token");
  assert.equal(options.agent, false);
  assert.equal(options.rejectUnauthorized, true);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.ttl, "60");
  assert.equal(options.headers["content-encoding"], "aes128gcm");
  assert.equal(Number(options.headers["content-length"]), body.byteLength);
  assert.ok(body.byteLength <= 4096);
  const plain = ece.decrypt(body, { version: "aes128gcm", privateKey: browser, authSecret: auth });
  assert.deepEqual(JSON.parse(plain.toString("utf8")), GENERIC);
  assert.equal(body.includes(Buffer.from(GENERIC.body)), false);
  const authorization = /^vapid t=([^,]+), k=([^,]+)$/.exec(options.headers.authorization);
  assert.ok(authorization);
  assert.equal(authorization[2], vapid.publicKey);
  const [encodedHeader, encodedClaims, encodedSignature] = authorization[1].split(".");
  assert.equal(JSON.parse(Buffer.from(encodedHeader, "base64url")).alg, "ES256");
  assert.ok(verify("SHA256", Buffer.from(encodedHeader + "." + encodedClaims),
    { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(encodedSignature, "base64url")));
  const claims = JSON.parse(Buffer.from(encodedClaims, "base64url"));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.sub, vapid.subject);
  const elapsed = claims.exp - Math.floor(Date.now() / 1000);
  assert.ok(elapsed > 0 && elapsed <= 24 * 60 * 60);
});

test("malformed/foreign endpoints and invalid keys never get a claim or request", async () => {
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/fixture-not-an-actual-token",
    "https://fcm.googleapis.com.example.invalid/fcm/send/fixture-not-an-actual-token",
    "https://fcm.googleapis.com:443/fcm/send/fixture-not-an-actual-token",
    "https://fcm.googleapis.com/fcm/send/fixture-not-an-actual-token?extra=yes",
    "https://fcm.googleapis.com/fcm/send/fixture-not-an-actual-token\n",
    "https://foreign.example.invalid/",
    "https://fcm.googleapis.com/other/fixture-not-an-actual-token",
  ]) {
    const { row, state, dispatch } = rehearsal({ row: { endpoint } });
    assert.deepEqual(await dispatch(row.workId), { status: "held" });
    assert.equal(state.permits, 0);
    assert.equal(state.requests.length, 0);
  }
  const { row, state, dispatch } = rehearsal({ row: { keys: { p256dh: "invalid", auth: "bad" } } });
  assert.deepEqual(await dispatch(row.workId), { status: "held" });
  assert.equal(state.permits, 0);
  assert.equal(state.requests.length, 0);
});

test("revocation, opt-out or binding/consent change during crypto preparation suppresses send", async () => {
  for (const changed of ["authorityRevision", "consentRevision", "bindingRevision", "active"]) {
    const { row, state, adapter } = rehearsal();
    const dispatch = createPushTransport({
      ...adapter,
      loadVapid: async () => {
        if (changed === "active") state.active = false;
        else row[changed]++;
        return vapid;
      },
    });
    assert.deepEqual(await dispatch(row.workId), { status: "held" });
    assert.equal(state.consumed, false);
    assert.equal(state.requests.length, 0);
  }
});

test("committed claim permits one attempt across workers, including unknown replies", async () => {
  for (const result of ["throw", 201, 302, 307, 403, 429, 503]) {
    const { row, state, adapter, dispatch } = rehearsal({ result });
    const anotherWorker = createPushTransport(adapter);
    const results = await Promise.all([dispatch(row.workId), anotherWorker(row.workId)]);
    assert.deepEqual(results.map(x => x.status).sort(), [result === 201 ? "accepted" : "uncertain-consumed", "held"].sort());
    assert.deepEqual(await anotherWorker(row.workId), { status: "held" });
    assert.equal(state.consumed, true);
    assert.equal(state.requests.length, 1);
  }
});

test("definitive provider revocation is distinct, still consumed, no retry or raw response", async () => {
  for (const result of [404, 410]) {
    const { row, state, dispatch } = rehearsal({ result });
    assert.deepEqual(await dispatch(row.workId), { status: "endpoint-revoked" });
    assert.deepEqual(await dispatch(row.workId), { status: "held" });
    assert.equal(state.requests.length, 1);
  }
});

test("uncertain or malformed durable authorization refuses transport", async () => {
  for (const approval of [false, "true", { committed: true }, "throw"]) {
    const { row, state, adapter } = rehearsal();
    const run = createPushTransport({
      ...adapter,
      consumeIfCurrent: async () => {
        if (approval === "throw") throw new Error("private fixture DB detail");
        return approval;
      },
    });
    assert.deepEqual(await run(row.workId), { status: approval === "throw" ? "uncertain-claim" : "held" });
    assert.equal(state.requests.length, 0);
  }
});

function signedPilot(rehearsed, overrides = {}) {
  const { row, adapter } = rehearsed;
  const config = {
    mode: "signed-fixture", enabled: true, pilotId: randomUUID(), ownerId: row.ownerId,
    depotId: row.depotId, deviceId: row.deviceId, gateRevision: 1,
    previewOrigin: "https://depotflow-preview.example.invalid",
    authOrigin: "https://depotflow-auth.example.invalid", expiresAt: 1_061_000,
    ...overrides.config,
  };
  const durable = {
    readScopedPending: async (id) => {
      const pending = await adapter.readPending(id);
      return pending && { ...pending, pilotId: config.pilotId, gateRevision: config.gateRevision };
    },
    consumeScopedIfCurrent: async (fence, scope) => {
      assert.equal(scope.pilotId, config.pilotId);
      assert.equal(scope.gateRevision, 1);
      assert.equal(scope.ownerId, row.ownerId);
      assert.equal(scope.depotId, row.depotId);
      assert.equal(scope.deviceId, row.deviceId);
      return adapter.consumeIfCurrent(fence);
    },
    ...overrides.durable,
  };
  return { config, dispatch: createIsolatedPilotDispatch({
    config, durable, loadVapid: adapter.loadVapid, requestDouble: adapter.request,
    now: () => 1_000_000, ...overrides.options,
  }) };
}

test("isolated pilot has no production path; absent, wrong origin or non-isolated auth do not read storage", async () => {
  const rehearsalCase = rehearsal();
  const { row, state } = rehearsalCase;
  for (const config of [
    { enabled: undefined }, { enabled: "true" }, { mode: "preview" },
    { previewOrigin: "https://preview.example.org" },
    { authOrigin: "https://depotflow-preview.example.invalid" },
  ]) {
    assert.deepEqual(await signedPilot(rehearsalCase, { config }).dispatch(row.workId), { status: "disabled" });
  }
  assert.deepEqual(await signedPilot(rehearsalCase, {
    options: { requestDouble: undefined },
  }).dispatch(row.workId), { status: "disabled" });
  assert.equal(state.reads, 0);
  assert.equal(state.requests.length, 0);
});

test("pilot rejects wrong owner/device and expiry; exact scope works once through the existing transport", async () => {
  for (const config of [{ ownerId: randomUUID() }, { deviceId: randomUUID() }, { expiresAt: 999_999 }]) {
    const c = rehearsal();
    assert.deepEqual(await signedPilot(c, { config }).dispatch(c.row.workId), { status: "held" });
    assert.equal(c.state.requests.length, 0);
    assert.equal(c.state.permits, 0);
  }
  const c = rehearsal();
  const pilot = signedPilot(c);
  assert.deepEqual(await pilot.dispatch(c.row.workId), { status: "accepted" });
  assert.deepEqual(await pilot.dispatch(c.row.workId), { status: "held" });
  assert.equal(c.state.requests.length, 1);
});

test("pilot expiry during preparation and durable gate revocation deny new attempts", async () => {
  for (const condition of ["expired", "revoked"]) {
    const c = rehearsal();
    let time = 1_000_000;
    const p = signedPilot(c, {
      durable: { consumeScopedIfCurrent: async () => false },
      options: {
        now: () => time,
        loadVapid: async () => {
          if (condition === "expired") time = 1_061_000;
          return vapid;
        },
      },
    });
    assert.deepEqual(await p.dispatch(c.row.workId), { status: "held" });
    assert.equal(c.state.requests.length, 0);
  }
});
