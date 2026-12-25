import {
  NodeClient,
  defaultStackParser,
  Scope,
  type ExhaustiveDataCollection,
} from "@sentry/node";
import { scrubServerEvent, serverErrorEvent } from "./server-event.ts";
import { serverMonitoringDsn } from "./environment.ts";
import { createDirectErrorTransport } from "./direct-transport.ts";

type ErrorTransportFactory = ConstructorParameters<typeof NodeClient>[0]["transport"];

// No global Sentry.init: no automatic request, console, exception, or OTel hooks.
export function createErrorClient(dsn: string, transport: ErrorTransportFactory = options => createDirectErrorTransport(dsn, options)) {
  const client = new NodeClient({
    dsn,
    transport: options => {
      const sink = transport(options);
      return {
        // Attachments, logs, metrics, traces, profiles, sessions, reports and
        // any mixed-category envelope never reach even the SDK transport.
        send: envelope => envelope[1].length === 1 && envelope[1][0][0].type === "event"
          ? sink.send(envelope) : Promise.resolve({ statusCode: 200 }),
        flush: timeout => sink.flush(timeout),
      };
    },
    stackParser: defaultStackParser,
    integrations: [],
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    } satisfies ExhaustiveDataCollection,
    includeServerName: false,
    includeLocalVariables: false,
    enableRuntimeChannelInjection: false,
    enableOpenTelemetrySetup: false,
    traceLifecycle: "static",
    tracePropagationTargets: [],
    propagateTraceparent: false,
    profileSessionSampleRate: 0,
    profileLifecycle: "manual",
    enhanceFetchErrorMessages: false,
    attachStacktrace: false,
    debug: false,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeSendLog: () => null,
    beforeSendMetric: () => null,
    beforeSendTransaction: () => null,
    environment: "production",
    beforeSend: event => scrubServerEvent(event),
  });
  // The manual client is never globally bound or initialized; no
  // integration/global async context setup is needed to capture our event.
  return client;
}

export function makeServerErrorReporter(
  createClient = createErrorClient,
  env: () => NodeJS.ProcessEnv = () => process.env,
  transport?: ErrorTransportFactory,
) {
  // Keep a single current-DSN transport: the SDK maintains category/global
  // rate limits in its transport, independently of the ephemeral client.
  // Its owner-bound drop callback is unnecessary (client reports are off).
  let pinnedDsn: string | undefined;
  let shared: ReturnType<ErrorTransportFactory> | undefined;
  type Slot = { closed: boolean; pending: boolean; used: boolean };
  let occupied: Slot | undefined;
  const release = (slot: Slot) => {
    if (occupied === slot && slot.closed && !slot.pending) occupied = undefined;
  };

  return async (error: unknown, routeType: unknown) => {
    const dsn = serverMonitoringDsn(env());
    if (!dsn) return;
    pinnedDsn ??= dsn;
    if (dsn !== pinnedDsn || occupied) return; // No rotation or queue in this process.
    let active: NodeClient | undefined;
    let slot: Slot | undefined;
    try {
      const event = serverErrorEvent(error, routeType);
      if (!event) return;
      const reserved: Slot = { closed: false, pending: false, used: false };
      slot = occupied = reserved;
      active = createClient(dsn, options => {
        const safeOptions = { ...options, recordDroppedEvent: () => {} };
        const sink = shared ??= transport ? transport(safeOptions) : createDirectErrorTransport(dsn, safeOptions);
        return {
          send: envelope => {
            // A late SDK task cannot start a send after its slot closed. Do
            // not release occupancy until the actual send settles.
            if (occupied !== reserved || reserved.closed || reserved.used) return Promise.resolve({});
            reserved.used = reserved.pending = true;
            const settled = () => { reserved.pending = false; release(reserved); };
            try {
              return Promise.resolve(sink.send(envelope)).then(
                response => { settled(); return response; },
                error => { settled(); throw error; },
              );
            } catch (error) {
              settled();
              throw error;
            }
          },
          flush: timeout => sink.flush(timeout),
        };
      });
      active.captureEvent(event, undefined, new Scope());
    } catch {
      // Monitoring is best effort, not a new failure path.
    } finally {
      // Close each client to remove its SDK beforeExit listener, and give
      // serverless delivery a bounded chance. Close timeout isn't a send
      // acknowledgement: an unsettled request retains the single slot.
      try { await active?.close(1000); } catch { /* never affect the request */ }
      if (slot) { slot.closed = true; release(slot); }
    }
  };
}

export const captureServerError = makeServerErrorReporter();
