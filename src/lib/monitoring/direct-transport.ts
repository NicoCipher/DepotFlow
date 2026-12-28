import { Agent, request as httpsRequest } from "node:https";
import { createTransport, type NodeClient } from "@sentry/node";

type TransportFactory = ConstructorParameters<typeof NodeClient>[0]["transport"];
type TransportOptions = Parameters<TransportFactory>[0];

const MAX_BODY = 64 * 1024;
const DEADLINE_MS = 2_000;

// Validate the SDK-generated endpoint independently against the pinned DSN.
// No tunnel, proxy, redirect, caller headers or custom TLS options.
export function createDirectErrorTransport(dsn: string, options: TransportOptions, request = httpsRequest) {
  if (!/^https:\/\/[\da-f]{32}@o\d+\.ingest(?:\.[a-z]{2})?\.sentry\.io\/\d+$/i.test(dsn)) throw new Error("Invalid monitoring destination");
  const target = new URL(dsn);
  const endpoint = new URL(options.url);
  const query = endpoint.searchParams;
  if (endpoint.origin !== target.origin || endpoint.pathname !== "/api" + target.pathname + "/envelope/" ||
      endpoint.username || endpoint.password || endpoint.hash || options.tunnel ||
      query.getAll("sentry_key").length !== 1 || query.get("sentry_key") !== target.username ||
      query.getAll("sentry_version").length !== 1 || query.get("sentry_version") !== "7" ||
      [...query.keys()].some(key => !["sentry_key", "sentry_version", "sentry_client"].includes(key)) ||
      query.getAll("sentry_client").length > 1 ||
      (query.has("sentry_client") && query.get("sentry_client") !== "sentry.javascript.node/11.29.0")) {
    throw new Error("Invalid monitoring endpoint");
  }

  // Keep SDK rate-limit interpretation, but use a fresh explicit direct agent
  // for each send (no ambient proxy or stale socket retry).
  return createTransport({ ...options, bufferSize: 1 }, ({ body }) => new Promise((resolve, reject) => {
    const length = typeof body === "string" ? Buffer.byteLength(body) : body.byteLength;
    if (length > MAX_BODY) { reject(new Error("Monitoring envelope too large")); return; }
    const agent = new Agent({ keepAlive: false, maxSockets: 1 });
    let response: { statusCode?: number; headers: { "retry-after": string | null; "x-sentry-rate-limits": string | null } } | undefined;
    let complete = false;
    let invalidResponse = false;
    let req: ReturnType<typeof httpsRequest> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => { if (timer) clearTimeout(timer); agent.destroy(); };
    const readHeader = (header: string | string[] | undefined) =>
      typeof header === "string" && header.length <= 1024 ? header : null;
    try {
      req = request({
        protocol: "https:", hostname: endpoint.hostname, port: 443,
        path: endpoint.pathname + endpoint.search, method: "POST", agent,
        rejectUnauthorized: true,
        headers: { "content-type": "application/x-sentry-envelope", "content-length": length, connection: "close" },
      }, res => {
        response = {
          statusCode: res.statusCode,
          headers: {
            "retry-after": readHeader(res.headers["retry-after"]),
            "x-sentry-rate-limits": readHeader(res.headers["x-sentry-rate-limits"]),
          },
        };
        let received = 0;
        res.on("data", chunk => {
          received += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
          if (received > MAX_BODY) { invalidResponse = true; req?.destroy(); }
        });
        res.once("end", () => { complete = !invalidResponse; });
        res.once("error", () => { invalidResponse = true; req?.destroy(); });
        res.once("aborted", () => { invalidResponse = true; req?.destroy(); });
      });
      // No retries: even a reused-socket reset is an uncertain single attempt.
      req.once("error", () => { invalidResponse = true; complete = false; req?.destroy(); });
      req.once("close", () => {
        cleanup();
        if (response && (complete || response.statusCode === 429 || response.headers["retry-after"] || response.headers["x-sentry-rate-limits"])) {
          // Preserve a known rate-limit response even if its discarded body
          // failed; never imply successful ingestion from a partial 2xx.
          resolve(complete || response.statusCode === 429 ? response : { headers: response.headers });
        } else reject(new Error("Monitoring send unconfirmed"));
      });
      timer = setTimeout(() => { invalidResponse = true; complete = false; req?.destroy(); }, DEADLINE_MS);
      timer.unref();
      req.end(body);
    } catch {
      // Once a request exists, let the close callback settle its slot.
      if (req) { invalidResponse = true; complete = false; req.destroy(); }
      else {
        cleanup();
        reject(new Error("Monitoring send unconfirmed"));
      }
    }
  }));
}
