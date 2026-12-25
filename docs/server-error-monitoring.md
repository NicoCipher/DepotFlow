# Private server error monitoring

DepotFlow uses the Next.js Node instrumentation hook and a manually
constructed, narrowly scoped Sentry Node client. It is inert without
`DEPOTFLOW_SENTRY_DSN` configured on the server; development, test, Edge,
and Vercel preview/staging are disabled. No browser SDK, build plugin,
source-map upload, tracing, profiling, Replay, logs, metrics, request
data, or customer/financial identifiers are collected.

The hook reports unexpected errors that Next.js surfaces to
`onRequestError`. Expected validation/checkout rejection results and
handled errors that do not reach the hook are not measured. No success
or payment analytics are collected.

Events contain a fixed error category, fixed description, synthetic
event ID/time and limited repository-owned static frame names with
bounded line/column numbers. Compiled server frames use a generic
name. Unrecognized paths and functions are discarded. Original error
messages, URLs, route parameters, headers, cookies, bodies, IDs, user,
stock, amounts, scope details, variables and source context never enter
the output. The last event handler reconstructs an allowlist and the
transport rejects non-error and mixed-category envelopes. The private
client does not register global instrumentation or install integrations;
its transient lifecycle flush listener is removed when the client closes.

Before any activation:
1. Confirm the exact approved Sentry project ingest DSN matches the
   supported Sentry SaaS HTTPS shape, then configure the production
   **server-only** environment variable separately. Never place DSNs
   in committed source; no access token or frontend key is needed.
2. Review the project's data retention, audience and free error quota
   separately. Do not enable additional paid products.
3. Verify an explicitly approved controlled error in a private environment
   using the approved project. The current tests do not send real network
   telemetry or prove hosted Sentry configuration. Do not use a real
   customer transaction as a synthetic failure test.

To turn off monitoring, remove the server DSN in deployment configuration
and follow the ordinary approved deployment process. No operation,
authentication, ledger or checkout action depends on monitoring.

Local tests: `node --experimental-strip-types --test src/domain/server-monitoring.test.ts`
uses a memory-only transport; `npm test` includes these regression tests.

Each process admits at most one error send at a time, without a waiting
queue. The SDK's first valid DSN is pinned for the process and its transport is reused so its HTTP retry-after
and category cooldowns persist across ephemeral clients. A timed-out
client close does not release the slot while the transport send is
unsettled; later errors are dropped until that send settles (or the
process restarts). A changed DSN is held until a process restart; an in-flight error is never
redirected to another project. The direct HTTPS executor uses one fresh
connection per error, no ambient proxy, no redirects or retries, strict
TLS, a two-second deadline and bounded discarded response bodies; SDK
rate-limit headers are still interpreted by the pinned SDK. This is a
process-local safety limit, not a global multi-instance quota or
guarantee of delivery.
