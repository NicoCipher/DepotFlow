import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createPhoneAlertsPreview, PHONE_WORKER_PATH, PHONE_WORKER_SCOPE } from "../../validation/phone_alerts_v1/controller.mjs";

const scope = {
  ownerId: "70000000-0000-4000-8000-000000000001",
  depotId: "70000000-0000-4000-8000-000000000002",
};
const DELAY = Promise.resolve();
type Permission = "default" | "granted" | "denied";
type Handle = { bindingId: string; unsubscribe(): Promise<boolean> };

function fixture(overrides: {
  ready?: boolean;
  mode?: "simulation";
  getOwner?: () => Promise<{ ownerId: string; depotId: string; memberKind: string; businessStatus: string }>;
  support?: boolean;
  permission?: Permission;
  answer?: () => Promise<Permission>;
  active?: () => boolean;
  workerActive?: boolean;
  existing?: boolean;
  owned?: boolean;
  enroll?: () => Promise<boolean>;
  revoke?: () => Promise<boolean>;
  unsubscribe?: boolean;
  freshWrappers?: boolean;
  replaceDuringTeardown?: boolean;
  anotherDepot?: boolean;
  unverifiedTeardown?: boolean;
} = {}) {
  const calls: string[] = [];
  let permission: Permission = overrides.permission ?? "default";
  let enrolledBinding: string | null = null;
  let nextBinding = 51;
  let workerActive = overrides.workerActive ?? true;
  let handle: Handle | null = null;

  function newHandle(): Handle {
    return {
      bindingId: "70000000-0000-4000-8000-" + String(nextBinding++).padStart(12, "0"),
      unsubscribe: async () => {
        calls.push("unsubscribe");
        if (overrides.unsubscribe === false) return false;
        handle = null;
        return true;
      },
    };
  }

  const worker = {
    scopePath: PHONE_WORKER_SCOPE,
    workerPath: PHONE_WORKER_PATH,
    get active() { return workerActive; },
    getSubscription: async () => handle && overrides.freshWrappers ? { ...handle } : handle,
    subscribe: async ({ userVisibleOnly }: { userVisibleOnly: true }) => {
      calls.push("subscribe");
      assert.equal(userVisibleOnly, true);
      return handle = newHandle();
    },
  };
  let prepared = !!overrides.existing;
  if (prepared) handle = newHandle();
  if (overrides.owned) enrolledBinding = handle?.bindingId ?? null;
  const panel = createPhoneAlertsPreview({
    scope, ready: "ready" in overrides ? overrides.ready : true,
    mode: "mode" in overrides ? overrides.mode : "simulation",
    verifyOwner: () => {
      calls.push("verify");
      return overrides.getOwner?.() ?? Promise.resolve({ ...scope, memberKind: "owner", businessStatus: "active" });
    },
    device: {
      getCapabilities: () => {
        calls.push("capability");
        return { secure: true, notifications: true, serviceWorker: true, push: overrides.support ?? true };
      },
      isGestureActive: overrides.active ?? (() => true),
      getPermission: () => permission,
      requestPermission: async () => {
        calls.push("permission");
        permission = await (overrides.answer?.() ?? Promise.resolve("granted"));
        return permission;
      },
      getWorker: async () => prepared ? worker : null,
      prepareWorker: async (path, targetScope) => {
        calls.push("prepare");
        assert.equal(path, PHONE_WORKER_PATH);
        assert.equal(targetScope, PHONE_WORKER_SCOPE);
        prepared = true;
        return worker;
      },
    },
    enrollment: {
      owns: async (given, value) => {
        assert.deepEqual(given, scope);
        return value.bindingId === enrolledBinding;
      },
      enroll: async (given, value) => {
        assert.deepEqual(given, scope);
        calls.push("enroll");
        if (overrides.enroll && !await overrides.enroll()) return false;
        enrolledBinding = value.bindingId;
        return true;
      },
      revoke: async (given, value) => {
        assert.deepEqual(given, scope);
        assert.equal(value.bindingId, enrolledBinding);
        calls.push("revoke");
        if (overrides.revoke && !await overrides.revoke()) return "unconfirmed";
        enrolledBinding = null;
        return overrides.anotherDepot ? "retained" : "last";
      },
      withNoRemainingBindings: async (bindingId, unsubscribe) => {
        if (overrides.unverifiedTeardown || overrides.anotherDepot || enrolledBinding === bindingId) return false;
        if (overrides.replaceDuringTeardown) handle = newHandle();
        return await unsubscribe();
      },
    },
  });
  return { panel, calls, binding: () => handle?.bindingId, activate: () => { workerActive = true; } };
}

test("off by default, and merely loading a configured preview never probes or prompts", async () => {
  for (const options of [{ ready: undefined }, { ready: false }, { mode: undefined }]) {
    const { panel, calls } = fixture(options);
    assert.equal(panel.state(), "unavailable");
    assert.equal(await panel.perform("enable", true), "unavailable");
    assert.deepEqual(calls, []);
  }
  const { panel, calls } = fixture();
  assert.equal(panel.state(), "not-enabled");
  assert.equal(await panel.perform("enable", false), "tap-again");
  assert.deepEqual(calls, []);
});

test("unsupported Android capabilities, denied notification permission, and wrong scope do nothing", async () => {
  for (const [options, result] of [
    [{ support: false }, "unsupported"],
    [{ permission: "denied" as const }, "blocked"],
    [{ getOwner: async () => ({ ...scope, ownerId: scope.depotId, memberKind: "owner", businessStatus: "active" }) }, "owner-required"],
    [{ getOwner: async () => ({ ...scope, depotId: scope.ownerId, memberKind: "owner", businessStatus: "active" }) }, "owner-required"],
    [{ getOwner: async () => ({ ...scope, memberKind: "staff", businessStatus: "active" }) }, "owner-required"],
  ] as const) {
    const { panel, calls } = fixture(options);
    assert.equal(await panel.perform("enable", true), result);
    assert.equal(calls.some(x => ["permission", "prepare", "subscribe", "enroll"].includes(x)), false);
  }
});

test("an explicit click can rehearse an enrollment once, then turn off only that local subscription", async () => {
  const { panel, calls } = fixture({ freshWrappers: true });
  assert.equal(await panel.perform("enable", true), "enabled");
  assert.equal(await panel.perform("enable", true), "enabled");
  assert.equal(await panel.perform("disable", true), "off");
  assert.equal(await panel.perform("disable", true), "off");
  assert.deepEqual(calls.filter(x => !["verify", "capability"].includes(x)),
    ["permission", "prepare", "subscribe", "enroll", "revoke", "unsubscribe"]);
});

test("a real replacement stays untouched even if the old binding was the depot's last one", async () => {
  const replacement = fixture({
    permission: "granted", existing: true, owned: true,
    freshWrappers: true, replaceDuringTeardown: true,
  });
  const before = replacement.binding();
  assert.equal(await replacement.panel.perform("disable", true), "uncertain");
  assert.ok(replacement.binding() && replacement.binding() !== before);
  assert.equal(replacement.calls.includes("unsubscribe"), false);
});

test("depot opt-out never unsubscribes the shared browser for another or unverified enrollment", async () => {
  const shared = fixture({ permission: "granted", existing: true, owned: true, anotherDepot: true });
  const before = shared.binding();
  assert.equal(await shared.panel.perform("disable", true), "off-for-depot");
  assert.equal(shared.binding(), before);
  assert.equal(shared.calls.includes("unsubscribe"), false);

  const unknownLease = fixture({ existing: true, owned: true, unverifiedTeardown: true });
  assert.equal(await unknownLease.panel.perform("disable", true), "uncertain");
  assert.equal(unknownLease.calls.includes("unsubscribe"), false);
  const lostRevoke = fixture({ existing: true, owned: true, revoke: async () => false });
  assert.equal(await lostRevoke.panel.perform("disable", true), "uncertain");
  assert.equal(lostRevoke.calls.includes("unsubscribe"), false);
});

test("never adopt or unsubscribe an existing device binding that isn't proved to belong here", async () => {
  const { panel, calls } = fixture({ existing: true, permission: "granted" });
  assert.equal(await panel.perform("enable", true), "other-binding");
  assert.equal(await panel.perform("disable", true), "other-binding");
  assert.equal(calls.some(x => ["permission", "subscribe", "enroll", "revoke", "unsubscribe"].includes(x)), false);
});

test("an installing worker or expired user gesture asks for another tap, not an automatic retry", async () => {
  const installing = fixture({ workerActive: false });
  assert.equal(await installing.panel.perform("enable", true), "tap-again");
  installing.activate();
  await DELAY;
  assert.equal(installing.calls.includes("subscribe"), false);
  assert.equal(await installing.panel.perform("enable", true), "enabled");
  assert.equal(installing.calls.filter(x => x === "permission").length, 1);

  const expired = fixture({ active: () => false });
  assert.equal(await expired.panel.perform("enable", true), "tap-again");
  assert.equal(expired.calls.includes("permission"), false);
  assert.equal(expired.calls.includes("subscribe"), false);
});

test("an ambiguous enrollment cleans up the new local subscription; uncertain opt-out isn't shown as off", async () => {
  const enrollment = fixture({ enroll: () => Promise.reject(new Error("lost acknowledgement")) });
  assert.equal(await enrollment.panel.perform("enable", true), "not-enabled");
  assert.equal(enrollment.calls.filter(x => x === "unsubscribe").length, 1);

  const uncertain = fixture({ existing: true, owned: true, unsubscribe: false });
  assert.equal(await uncertain.panel.perform("disable", true), "uncertain");
  assert.equal(uncertain.calls.includes("permission"), false);
  assert.equal(uncertain.calls.filter(x => x === "unsubscribe").length, 1);
});

test("never attach after membership disappears, and do not prompt again on an in-flight second click", async () => {
  let personIsOwner = true;
  let resolvePermission: (value: Permission) => void = () => {};
  const delayed = new Promise<Permission>(resolve => { resolvePermission = resolve; });
  const { panel, calls } = fixture({
    getOwner: async () => ({ ...scope, memberKind: personIsOwner ? "owner" : "staff", businessStatus: "active" }),
    answer: () => delayed,
  });
  const first = panel.perform("enable", true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await panel.perform("enable", true), "busy");
  personIsOwner = false;
  resolvePermission("granted");
  assert.equal(await first, "owner-required");
  assert.equal(calls.filter(x => x === "permission").length, 1);
  assert.equal(calls.includes("prepare"), false);
  assert.equal(calls.includes("enroll"), false);
});

test("versioned fixture worker only shows generic copy and opens the signed-in same-origin picker", async () => {
  assert.equal(PHONE_WORKER_SCOPE, "/_depotflow/phone-alerts/");
  assert.equal(PHONE_WORKER_PATH, PHONE_WORKER_SCOPE + "worker-v1.js");
  assert.equal(existsSync(new URL("../../public" + PHONE_WORKER_PATH, import.meta.url)), false);
  const workerSource = readFileSync(new URL("../../validation/phone_alerts_v1/worker-v1.js", import.meta.url), "utf8");
  const handlers = new Map<string, (event: object) => void>();
  const shown: string[] = [];
  const opened: string[] = [];
  let focused = 0;
  let includeAppWindow = false;
  let closed = 0;
  // No caches, fetch or real Notifications API exists in this test context.
  runInNewContext(workerSource, {
    URL,
    self: {
      location: { origin: "https://depot.example.test" },
      addEventListener: (key: string, listener: (event: object) => void) => handlers.set(key, listener),
      registration: {
        showNotification: async (title: string, options: { body: string }) => {
          shown.push(title, options.body);
        },
      },
      clients: {
        matchAll: async () => [
          { url: "https://evil.example.test/businesses", focus: async () => assert.fail("foreign window") },
          ...(includeAppWindow ? [{ url: "https://depot.example.test/businesses", focus: async () => { focused += 1; } }] : []),
        ],
        openWindow: async (url: string) => opened.push(url),
      },
    },
  });
  assert.deepEqual([...handlers.keys()], ["push", "notificationclick"]);
  let done: Promise<unknown> = Promise.resolve();
  const waitUntil = (promise: Promise<unknown>) => { done = promise; };
  handlers.get("push")?.({ waitUntil, get data() { throw new Error("payload is private"); } });
  await done;
  assert.deepEqual(shown, ["DepotFlow", "Open DepotFlow to see what needs attention."]);
  const event = {
    waitUntil,
    notification: { close: () => { closed += 1; }, get data() { throw new Error("untrusted click payload"); } },
  };
  handlers.get("notificationclick")?.(event);
  await done;
  assert.deepEqual(opened, ["https://depot.example.test/businesses"]);
  includeAppWindow = true;
  handlers.get("notificationclick")?.(event);
  await done;
  assert.equal(focused, 1);
  assert.equal(opened.length, 1);
  assert.equal(closed, 2);
});
