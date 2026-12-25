import {
  NodeClient,
  defaultStackParser,
  makeNodeTransport,
  Scope,
  type ExhaustiveDataCollection,
} from "@sentry/node";
import { scrubServerEvent, serverErrorEvent } from "./server-event.ts";
import { serverMonitoringDsn } from "./environment.ts";

// No global Sentry.init: no automatic request, console, exception, or OTel hooks.
export function createErrorClient(dsn: string, transport: ConstructorParameters<typeof NodeClient>[0]["transport"] = makeNodeTransport) {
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
) {
  return async (error: unknown, routeType: unknown) => {
    const dsn = serverMonitoringDsn(env());
    if (!dsn) return;
    let active: NodeClient | undefined;
    try {
      const event = serverErrorEvent(error, routeType);
      if (!event) return;
      active = createClient(dsn);
      active.captureEvent(event, undefined, new Scope());
    } catch {
      // Monitoring is best effort, not a new failure path.
    } finally {
      // NodeClient installs its own beforeExit flush listener even without
      // init(). Close this ephemeral client so no listener accumulates.
      // close() also gives the serverless caller a bounded chance to send.
      try { await active?.close(1000); } catch { /* never affect the request */ }
    }
  };
}

export const captureServerError = makeServerErrorReporter();
