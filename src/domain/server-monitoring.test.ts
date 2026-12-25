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
  const reporter = makeServerErrorReporter((dsn, transport) => {
    builds += 1;
    return createErrorClient(dsn, transport);
  }, () => env, () => ({
    send: async value => { sink.push(value); return { statusCode: 200 }; },
    flush: async () => true,
  }));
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

const approvedDsn = "https://0123456789abcdef0123456789abcdef@o0.ingest.sentry.io/1";
const productionEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "production", NEXT_RUNTIME: "nodejs", DEPOTFLOW_SENTRY_DSN: approvedDsn,
});

test("actual SDK transport retains Retry-After and category limits across ephemeral clients", async t => {
  const { createTransport } = await import("@sentry/node");
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  let calls = 0;
  let transports = 0;
  const env = productionEnv();
  const reporter = makeServerErrorReporter(createErrorClient, () => env, options => {
    transports++;
    return createTransport(options, async request => {
      assert.ok(!new TextDecoder().decode(typeof request.body === "string" ? new TextEncoder().encode(request.body) : request.body).includes(secret));
      calls++;
      if (calls === 1) return { statusCode: 429, headers: { "retry-after": "120", "x-sentry-rate-limits": null } };
      if (calls === 2) return { statusCode: 200, headers: { "retry-after": null, "x-sentry-rate-limits": "60:error:project" } };
      return { statusCode: 200 };
    });
  });
  const report = () => reporter(new Error(secret), "route");
  await report();
  env.DEPOTFLOW_SENTRY_DSN = approvedDsn.replace(/\/1$/, "/2");
  await report();
  env.DEPOTFLOW_SENTRY_DSN = approvedDsn;
  await report();
  assert.equal(calls, 1);
  clock += 120_000;
  await report();
  assert.equal(calls, 2);
  clock += 59_999;
  await report();
  assert.equal(calls, 2);
  clock += 1;
  await report();
  assert.equal(calls, 3);
  assert.equal(transports, 1);
});

test("one actual stalled send remains reserved after close timeout, no queue or DSN crossover", async () => {
  const { createTransport } = await import("@sentry/node");
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  const env = productionEnv();
  let builds = 0, calls = 0;
  const urls: string[] = [];
  let release: (() => void) | undefined;
  const reporter = makeServerErrorReporter((dsn, transport) => {
    builds++;
    return createErrorClient(dsn, transport);
  }, () => env, options => {
    urls.push(options.url);
    return createTransport(options, () => {
      calls++;
      if (calls > 1) return Promise.resolve({ statusCode: 200 });
      return new Promise(resolve => { release = () => resolve({ statusCode: 200 }); });
    });
  });
  // The SDK's timeout is unref'ed; a live server naturally keeps the loop alive.
  const timer = setInterval(() => {}, 50);
  try {
    await Promise.all(Array.from({ length: 12 }, () => reporter(new Error(secret), "route")));
    assert.equal(builds, 1);
    assert.equal(calls, 1);
    env.DEPOTFLOW_SENTRY_DSN = approvedDsn.replace(/\/1$/, "/2");
    await reporter(new Error(secret), "route");
    assert.equal(builds, 1);
    assert.equal(calls, 1);
    assert.ok(release);
    release();
    await new Promise<void>(resolve => setImmediate(resolve));
    env.DEPOTFLOW_SENTRY_DSN = "https://0123456789abcdef0123456789abcdef@foreign.invalid/2";
    await reporter(new Error(secret), "route");
    delete env.DEPOTFLOW_SENTRY_DSN;
    await reporter(new Error(secret), "route");
    assert.equal(builds, 1);
    env.DEPOTFLOW_SENTRY_DSN = approvedDsn.replace(/\/1$/, "/2");
    await reporter(new Error(secret), "route");
    assert.equal(builds, 1);
    env.DEPOTFLOW_SENTRY_DSN = approvedDsn;
    await reporter(new Error(secret), "route");
    assert.equal(builds, 2);
    assert.equal(calls, 2);
    assert.equal(urls.length, 1);
    assert.ok(urls[0].includes("/api/1/envelope/"));
  } finally { release?.(); clearInterval(timer); }
});

test("throwing or rejecting transport never breaks reporter and releases the occupied slot", async () => {
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  let calls = 0;
  const reporter = makeServerErrorReporter(createErrorClient, productionEnv, () => ({
    send: () => {
      calls++;
      if (calls === 1) throw new Error(secret);
      if (calls === 2) return Promise.reject(new Error(secret));
      return Promise.resolve({ statusCode: 200 });
    },
    flush: async () => true,
  }));
  for (let i = 0; i < 3; i++) await assert.doesNotReject(reporter(new Error(secret), "route"));
  assert.equal(calls, 3);
});

test("closed reporter transport cannot send again or bypass the current slot", async () => {
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  let client: ReturnType<typeof createErrorClient> | undefined;
  let sends = 0;
  const reporter = makeServerErrorReporter((dsn, transport) => {
    client = createErrorClient(dsn, transport);
    return client;
  }, productionEnv, () => ({
    send: async () => { sends++; return { statusCode: 200 }; },
    flush: async () => true,
  }));
  await reporter(new Error(secret), "route");
  assert.equal(sends, 1);
  const old = client?.getTransport();
  assert.ok(old);
  const headers = { event_id: "a".repeat(32), sent_at: new Date().toISOString() };
  await old.send([headers, [[{ type: "event" }, {} as never]]]);
  assert.equal(sends, 1);
  await reporter(new Error(secret), "route");
  await old.send([headers, [[{ type: "event" }, {} as never]]]);
  assert.equal(sends, 2);
});

test("actual SDK old executor retries reused socket and uses ambient proxy; direct executor does neither", async () => {
  const { PassThrough } = await import("node:stream");
  const { makeNodeTransport } = await import("@sentry/node");
  const { createDirectErrorTransport } = await import("../lib/monitoring/direct-transport.ts");
  const { Agent } = await import("node:https");
  const url = "https://o0.ingest.sentry.io/api/1/envelope/?sentry_version=7&sentry_key=0123456789abcdef0123456789abcdef";
  const options = { url, recordDroppedEvent: () => {} };
  const envelope = [{ event_id:"a".repeat(32), sent_at: new Date().toISOString() }, [[{ type: "event" }, {} as never]]] as Parameters<ReturnType<typeof makeNodeTransport>["send"]>[0];
  let attempts = 0;
  let oldAgent: unknown;
  const fakeRequest = (opts: { agent: unknown }) => {
    attempts++;
    oldAgent = opts.agent;
    const stream = new PassThrough();
    Object.assign(stream, { reusedSocket: true });
    stream.once("finish", () => {
      stream.emit("error", Object.assign(new Error(secret), { code: "ECONNRESET" }));
      stream.destroy();
    });
    return stream;
  };
  const prior = process.env.https_proxy;
  const noProxy = process.env.no_proxy;
  try {
    process.env.https_proxy = "http://proxy.invalid:3128";
    delete process.env.no_proxy;
    const old = makeNodeTransport({ ...options, httpModule: { request: fakeRequest } as never });
    await assert.rejects(Promise.resolve(old.send(envelope)));
    assert.equal(attempts, 2);
    assert.equal((oldAgent as object).constructor.name, "HttpsProxyAgent");
    attempts = 0;
    const direct = createDirectErrorTransport(approvedDsn, options, fakeRequest as never);
    await assert.rejects(Promise.resolve(direct.send(envelope)), { message: "Monitoring send unconfirmed" });
    assert.equal(attempts, 1);
    assert.ok(oldAgent instanceof Agent);
  } finally {
    if (prior === undefined) delete process.env.https_proxy; else process.env.https_proxy = prior;
    if (noProxy === undefined) delete process.env.no_proxy; else process.env.no_proxy = noProxy;
  }
});

test("direct transport validates exact destination, preserves rate headers, never follows redirect", async () => {
  const { PassThrough } = await import("node:stream");
  const { createDirectErrorTransport } = await import("../lib/monitoring/direct-transport.ts");
  const { Agent } = await import("node:https");
  const url = "https://o0.ingest.sentry.io/api/1/envelope/?sentry_version=7&sentry_key=0123456789abcdef0123456789abcdef";
  const options = { url, recordDroppedEvent: () => {} };
  let attempts = 0;
  const responseHeaders = { location: "https://foreign.invalid/" + secret, "retry-after": "120" };
  const fakeRequest = (opts: { agent: unknown; hostname: string; rejectUnauthorized: boolean; path: string; method: string }, cb: (response: object) => void) => {
    attempts++;
    assert.ok(opts.agent instanceof Agent);
    assert.equal(opts.hostname, "o0.ingest.sentry.io");
    assert.equal(opts.rejectUnauthorized, true);
    assert.equal(opts.path, new URL(url).pathname + new URL(url).search);
    assert.equal(opts.method, "POST");
    const request = new PassThrough();
    request.once("finish", () => {
      const response = new PassThrough();
      Object.assign(response, { statusCode: 302, headers: responseHeaders });
      cb(response);
      response.once("end", () => request.destroy());
      response.end(secret);
    });
    return request;
  };
  for (const wrong of [url.replace("api/1", "api/2"), url.replace("o0.", "o1."), url + "&extra=private", url.replace("https:", "http:")]) {
    assert.throws(() => createDirectErrorTransport(approvedDsn, { ...options, url: wrong }, fakeRequest as never));
  }
  const direct = createDirectErrorTransport(approvedDsn, options, fakeRequest as never);
  const envelope = [{ event_id:"a".repeat(32), sent_at: new Date().toISOString() }, [[{ type: "event" }, {} as never]]] as Parameters<typeof direct.send>[0];
  const first = await direct.send(envelope);
  assert.deepEqual(first, { statusCode: 302, headers: { "retry-after": "120", "x-sentry-rate-limits": null } });
  assert.ok(!JSON.stringify(first).includes(secret));
  await direct.send(envelope);
  assert.equal(attempts, 1);
  const oversized = createDirectErrorTransport(approvedDsn, options, ((_opts: unknown, cb: (response: object) => void) => {
    const request = new PassThrough({autoDestroy:false});
    request.once("finish", () => {
      const response = new PassThrough();
      Object.assign(response, { statusCode: 200, headers: {} });
      cb(response);
      response.end(Buffer.alloc(65_537));
    });
    return request;
  }) as never);
  await assert.rejects(Promise.resolve(oversized.send(envelope)), {message:"Monitoring send unconfirmed"});
});

test("actual client direct executor drains bounded responses, times out and never retries", async () => {
  const { PassThrough } = await import("node:stream");
  const { createErrorClient, makeServerErrorReporter } = await import("../lib/monitoring/server.ts");
  const { createDirectErrorTransport } = await import("../lib/monitoring/direct-transport.ts");
  let attempts = 0;
  let outstanding: InstanceType<typeof PassThrough> | undefined;
  let connected: (() => void) | undefined;
  const started = new Promise<void>(resolve => { connected = resolve; });
  const fakeRequest = (_opts: unknown, cb: (response: object) => void) => {
    attempts++;
    const request = new PassThrough({autoDestroy:false});
    request.resume();
    request.once("finish", () => {
      if (attempts === 1) {
        // No response: don't settle before the actual request closes.
        outstanding = request;
        connected?.();
        return;
      }
      const res = new PassThrough();
      Object.assign(res, { statusCode: 200, headers: {} });
      cb(res);
      if (attempts === 2) res.end(Buffer.alloc(65_537));
      else {
        res.once("end", () => request.destroy());
        res.end("ok");
      }
    });
    return request;
  };
  const reporter = makeServerErrorReporter(createErrorClient, productionEnv,
    options => createDirectErrorTransport(approvedDsn, options, fakeRequest as never));
  const timer = setInterval(() => {}, 50);
  try {
    const first = reporter(new Error(secret), "route");
    await started;
    await first; // caller's shorter close deadline
    assert.equal(outstanding?.destroyed, false);
    await reporter(new Error(secret), "route");
    assert.equal(attempts, 1);
    await new Promise<void>(resolve => outstanding?.once("close", resolve));
    await new Promise<void>(resolve => setImmediate(resolve));
    // Actual deadline destroys the request and releases the slot.
    assert.equal(outstanding?.destroyed, true);
    await reporter(new Error(secret), "route"); // bounded oversized body rejected
    await reporter(new Error(secret), "route"); // normal response still works
    assert.equal(attempts, 3);
  } finally { outstanding?.destroy(); clearInterval(timer); }
});
