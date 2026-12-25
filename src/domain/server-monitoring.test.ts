import assert from "node:assert/strict";
import { test } from "node:test";
import { scrubServerEvent, serverErrorEvent } from "../lib/monitoring/server-event.ts";
import { onRequestError } from "../instrumentation.ts";
import { serverMonitoringDsn } from "../lib/monitoring/environment.ts";

const secret = "customer_123-token_456-NGN_7000-stock_9";

test("allowlist retains a static stack frame, drops error data and URL identifiers", () => {
  const error = new Error(secret);
  error.stack = [
    "Error: " + secret,
    "    at " + secret + " (https://example.invalid/" + secret + "?token=2:2:3)",
    "    at " + secret + " (/home/" + secret + "/src/lib/sales/data.ts:50:5)",
  ].join("\n");
  const event = serverErrorEvent(error, "action");
  assert.ok(event);
  assert.deepEqual(event.exception.values[0].stacktrace?.frames, [{
    filename: "src/lib/sales/data.ts", lineno: 50, colno: 5, in_app: true,
  }]);
  assert.equal(event.exception.values[0].type, "DF_SERVER_ACTION_ERROR");
  assert.ok(!JSON.stringify(event).includes(secret));
  assert.ok(!JSON.stringify(event).includes("example.invalid"));
});

test("final event is reconstructed; injected extras cannot escape", () => {
  const event = scrubServerEvent({
    request: { data: secret, headers: { cookie: secret }, url: secret },
    user: { id: secret }, tags: { token: secret }, contexts: { stock: secret },
    extra: { money: secret }, breadcrumbs: [{ message: secret }],
    message: secret, event_id: secret, release: secret,
    exception: { values: [{
      type: "DF_SERVER_ROUTE_ERROR", value: secret, mechanism: { data: secret },
      stacktrace: { frames: [
        { filename: secret, lineno: 1, colno: 1 },
        { filename: "src/proxy.ts", lineno: 10, colno: 1, vars: { payment: secret }, context_line: secret },
      ] },
    }] },
  });
  assert.ok(event);
  assert.deepEqual(Object.keys(event).sort(), ["environment", "event_id", "exception", "fingerprint", "level", "platform", "timestamp", "type"]);
  assert.ok(!JSON.stringify(event).includes(secret));
  assert.equal(event.exception.values[0].stacktrace?.frames.length, 1);
  assert.equal(scrubServerEvent({ message: secret }), null);
});

test("unknown route context is generic and navigation exceptions are ignored", () => {
  assert.equal(serverErrorEvent(new Error(secret), secret)?.exception.values[0].type, "DF_SERVER_ERROR");
  assert.equal(serverErrorEvent(Object.assign(new Error(secret), { digest: "NEXT_REDIRECT;" + secret }), "render"), null);
});

test("actual Next instrumentation entry is inert without DSN or outside Node production", async () => {
  // The request/context values are deliberately sensitive, but must never be used.
  const request = { path: secret, method: "POST", headers: { Cookie: secret } };
  const context = {
    routerKind: "App Router", routePath: secret, routeType: "action", renderSource: "react-server-components", revalidateReason: undefined,
  } as const;
  const error = Object.assign(new Error(secret), { digest: secret });
  const prior = { runtime: process.env.NEXT_RUNTIME, env: process.env.NODE_ENV, dsn: process.env.DEPOTFLOW_SENTRY_DSN };
  try {
    process.env.NEXT_RUNTIME = "nodejs";
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.DEPOTFLOW_SENTRY_DSN;
    await onRequestError(error, request, context);
    process.env.DEPOTFLOW_SENTRY_DSN = "https://invalid@example.invalid/1";
    process.env.NEXT_RUNTIME = "edge";
    await onRequestError(error, request, context);
    process.env.NEXT_RUNTIME = "nodejs";
    Object.assign(process.env, { NODE_ENV: "test" });
    await onRequestError(error, request, context);
  } finally {
    for (const [key, value] of [["NEXT_RUNTIME", prior.runtime], ["NODE_ENV", prior.env], ["DEPOTFLOW_SENTRY_DSN", prior.dsn]] as const) {
      if (value === undefined) delete process.env[key]; else Object.assign(process.env, { [key]: value });
    }
  }
});

test("real SDK sends only an allowlisted error envelope to an in-memory transport", async () => {
  const { createErrorClient } = await import("../lib/monitoring/server.ts");
  const { Scope } = await import("@sentry/node");
  const captured: unknown[] = [];
  const client = createErrorClient("https://0123456789abcdef0123456789abcdef@o0.ingest.sentry.io/1", () => ({
    send: async envelope => {
      captured.push(envelope);
      return { statusCode: 200 };
    },
    flush: async () => true,
  }));
  const error = new Error(secret);
  error.stack = "Error: " + secret + "\n    at /private/" + secret + "/src/lib/sales/data.ts:12:1";
  const event = serverErrorEvent(error, "action");
  assert.ok(event);
  try {
    assert.deepEqual(client.getOptions().integrations, []);
    assert.deepEqual(client.getIntegrationNames(), []);
    assert.equal(client.getOptions().enableRuntimeChannelInjection, false);
    assert.equal(client.getOptions().enableOpenTelemetrySetup, false);
    assert.equal(client.getOptions().tracesSampleRate, undefined);
    assert.equal(client.getOptions().tracesSampler, undefined);
    assert.equal(client.getOptions().traceLifecycle, "static");
    assert.equal(client.getOptions().profileSessionSampleRate, 0);
    const scope = new Scope();
    scope.setUser({ id: secret, email: secret });
    scope.setExtra("payment", secret);
    scope.addBreadcrumb({ message: secret });
    client.captureEvent({
      ...event,
      request: { url: "https://example.invalid/" + secret, headers: { Cookie: secret }, data: { stock: secret } },
      extra: { password: secret }, tags: { customer: secret },
      message: secret,
    }, undefined, scope);
    await client.flush(1000);
    assert.equal(captured.length, 1);
    const headers = { event_id: "a".repeat(32), sent_at: new Date().toISOString() };
    await client.getTransport()?.send([headers, [[{ type: "session" }, {} as never]]]);
    await client.getTransport()?.send([headers, [[{ type: "event" }, {} as never], [{ type: "attachment", length: 6, filename: "dummy.txt" }, "secret"]]]);
    assert.equal(captured.length, 1);
    const envelope = captured[0] as [unknown, [Record<string, unknown>, Record<string, unknown>][]];
    assert.equal(envelope[1].length, 1);
    assert.equal(envelope[1][0][0].type, "event");
    assert.ok(!JSON.stringify(envelope).includes(secret));
    assert.ok(JSON.stringify(envelope).includes("DF_SERVER_ACTION_ERROR"));
    assert.ok(JSON.stringify(envelope).includes("src/lib/sales/data.ts"));
    const transmitted = envelope[1][0][1];
    for (const key of ["request", "user", "extra", "tags", "contexts", "breadcrumbs", "message"]) {
      assert.equal(Object.hasOwn(transmitted, key), false, key);
    }
  } finally {
    await client.close(1000);
  }
});

test("hosted preview, foreign endpoints and missing DSN cannot instantiate monitoring", () => {
  const env = {
    NODE_ENV: "production", NEXT_RUNTIME: "nodejs",
    DEPOTFLOW_SENTRY_DSN: "https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/1",
  } as const;
  assert.equal(serverMonitoringDsn(env), env.DEPOTFLOW_SENTRY_DSN);
  assert.equal(serverMonitoringDsn({ ...env, VERCEL_ENV: "preview" }), undefined);
  assert.equal(serverMonitoringDsn({ ...env, NODE_ENV: "test" }), undefined);
  assert.equal(serverMonitoringDsn({ ...env, DEPOTFLOW_SENTRY_DSN: "" }), undefined);
  assert.equal(serverMonitoringDsn({ ...env, DEPOTFLOW_SENTRY_DSN: secret }), undefined);
  assert.equal(serverMonitoringDsn({ ...env, DEPOTFLOW_SENTRY_DSN: "https://0123456789abcdef0123456789abcdef@example.invalid/1" }), undefined);
});

test("server reporter handles synthetic production failure once and leaves off/error control flows inert", async () => {
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  const sink: unknown[] = [];
  let builds = 0;
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", NEXT_RUNTIME: "nodejs" };
  const reporter = makeServerErrorReporter(dsn => {
    builds += 1;
    return createErrorClient(dsn, () => ({
      send: async value => { sink.push(value); return { statusCode: 200 }; },
      flush: async () => true,
    }));
  }, () => env);
  await reporter(new Error(secret), "route");
  assert.equal(builds, 0);
  Object.assign(env, { NODE_ENV: "production", DEPOTFLOW_SENTRY_DSN: "https://0123456789abcdef0123456789abcdef@o0.ingest.sentry.io/1" });
  await reporter(Object.assign(new Error(secret), { digest: "NEXT_REDIRECT;" + secret }), "render");
  assert.equal(builds, 0);
  const listeners = process.listenerCount("beforeExit");
  const globalUnhandled = process.listenerCount("unhandledRejection");
  const globalUncaught = process.listenerCount("uncaughtException");
  await reporter(new Error(secret), "route");
  assert.equal(process.listenerCount("beforeExit"), listeners);
  assert.equal(process.listenerCount("unhandledRejection"), globalUnhandled);
  assert.equal(process.listenerCount("uncaughtException"), globalUncaught);
  assert.equal(builds, 1);
  assert.equal(sink.length, 1);
  assert.ok(!JSON.stringify(sink).includes(secret));
  assert.ok(JSON.stringify(sink).includes("DF_SERVER_ROUTE_ERROR"));
});
