/** Privacy boundary: reconstruct, never mutate or redact an arbitrary event. */
import { randomUUID } from "node:crypto";

const errorCodes = {
  render: "DF_SERVER_RENDER_ERROR",
  route: "DF_SERVER_ROUTE_ERROR",
  action: "DF_SERVER_ACTION_ERROR",
  proxy: "DF_SERVER_PROXY_ERROR",
  middleware: "DF_SERVER_PROXY_ERROR",
} as const;

type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes] | "DF_SERVER_ERROR";

const codes = new Set<string>([...Object.values(errorCodes), "DF_SERVER_ERROR"]);

// Only repository-owned static filenames can leave the server. No route params,
// absolute paths, function names, query string, source context, or locals.
const frameFiles = [
  "src/proxy.ts",
  "src/lib/supabase/server.ts",
  "src/lib/auth/owner.ts",
  "src/lib/businesses/depot-page-session.ts",
  "src/lib/sales/data.ts",
  "src/lib/payments/data.ts",
  "src/lib/customers/data.ts",
  "src/app/api/businesses/[businessId]/checkout/review/route.ts",
  "src/app/api/sales/review/route.ts",
  "src/app/api/sales/customer-balance/route.ts",
  "src/app/businesses/[businessId]/sales/actions.ts",
  "src/app/businesses/[businessId]/sales/shared-checkout-actions.ts",
  "src/app/businesses/[businessId]/stock/actions.ts",
  "src/app/businesses/[businessId]/customers/actions.ts",
] as const;

type SafeFrame = {
  filename: string;
  lineno: number;
  colno: number;
  in_app: true;
};

type SafeEvent = {
  type: undefined;
  event_id: string;
  timestamp: number;
  platform: "node";
  level: "error";
  environment: "production";
  fingerprint: string[];
  exception: {
    values: [{
      type: ErrorCode;
      value: "Unexpected DepotFlow server error";
      stacktrace?: { frames: SafeFrame[] };
    }];
  };
};

type UnknownObject = Record<string, unknown>;

function object(value: unknown): UnknownObject {
  return typeof value === "object" && value !== null ? value as UnknownObject : {};
}

function boundedNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1_000_000;
}

function safeFrame(frame: unknown): SafeFrame | undefined {
  const candidate = object(frame);
  const filename = candidate.filename;
  if (
    typeof filename !== "string" ||
    !(frameFiles.some(file => file === filename) || filename === "server-module.js") ||
    !boundedNumber(candidate.lineno) ||
    !boundedNumber(candidate.colno)
  ) return undefined;
  return { filename, lineno: candidate.lineno, colno: candidate.colno, in_app: true };
}

function safeFrames(error: unknown): SafeFrame[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  const frames: SafeFrame[] = [];
  // Ignore the first line (the original error description).
  for (const line of error.stack.slice(0, 16384).split("\n").slice(1, 17)) {
    const match = /^\s*at\s+(?:[^()]*\()?([^()]+):(\d{1,7}):(\d{1,7})\)?\s*$/.exec(line);
    if (!match) continue;
    const path = match[1].trim().replaceAll("\\", "/");
    if (/[?#\r\n]/.test(path)) continue;
    const filename = frameFiles.find(file => path === file || path.endsWith("/" + file)) ??
      (/\/(?:\.next\/server)\/[^?#]+\.js$/.test(path) ? "server-module.js" : undefined);
    const frame = safeFrame({ filename, lineno: Number(match[2]), colno: Number(match[3]) });
    if (frame) frames.push(frame);
    if (frames.length === 8) break;
  }
  return frames.reverse();
}

function makeEvent(code: ErrorCode, frames: SafeFrame[]): SafeEvent {
  const last = frames.at(-1);
  return {
    type: undefined,
    event_id: randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    environment: "production",
    fingerprint: last ? [code, last.filename, String(last.lineno)] : [code],
    exception: {
      values: [{
        type: code,
        value: "Unexpected DepotFlow server error",
        ...(frames.length ? { stacktrace: { frames } } : {}),
      }],
    },
  };
}

export function serverErrorEvent(error: unknown, routeType: unknown): SafeEvent | null {
  // Next's control-flow exceptions are not user failures.
  const digest = object(error).digest;
  if (typeof digest === "string" &&
      /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;|NEXT_NOT_FOUND$)/.test(digest)) return null;
  const code = typeof routeType === "string" && Object.hasOwn(errorCodes, routeType)
    ? errorCodes[routeType as keyof typeof errorCodes]
    : "DF_SERVER_ERROR";
  return makeEvent(code, safeFrames(error));
}

/** Reject non-DepotFlow event shapes; rebuild every emitted field. */
export function scrubServerEvent(event: unknown): SafeEvent | null {
  const values = object(object(event).exception).values;
  if (!Array.isArray(values) || values.length !== 1) return null;
  const exception = object(values[0]);
  if (typeof exception.type !== "string" || !codes.has(exception.type)) return null;
  const rawFrames = object(exception.stacktrace).frames;
  const frames = Array.isArray(rawFrames)
    ? rawFrames.slice(0, 8).flatMap(frame => safeFrame(frame) ?? [])
    : [];
  return makeEvent(exception.type as ErrorCode, frames);
}
