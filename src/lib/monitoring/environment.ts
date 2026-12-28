// Only the dedicated, explicitly configured Sentry SaaS project can be a target.
// A missing or malformed DSN is silent, and preview/development are always off.
export function serverMonitoringDsn(env: NodeJS.ProcessEnv): string | undefined {
  if (env.NEXT_RUNTIME !== "nodejs" || env.NODE_ENV !== "production") return undefined;
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "production") return undefined;
  const dsn = env.DEPOTFLOW_SENTRY_DSN?.trim();
  if (!dsn || !/^https:\/\/[\da-f]{32}@o\d+\.ingest(?:\.[a-z]{2})?\.sentry\.io\/\d+$/i.test(dsn)) return undefined;
  return dsn;
}
