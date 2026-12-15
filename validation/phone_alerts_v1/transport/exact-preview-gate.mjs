// Offline policy contract only. No route, env reader, token verifier, DB or transport.
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const VERCEL_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const PROJECT = /^prj_[A-Za-z0-9]{8,64}$/;
const DEPLOYMENT = /^dpl_[A-Za-z0-9]{8,64}$/;
const SUPABASE_REF = /^[a-z0-9]{20}$/;
const WORKER = "/_depotflow/phone-alerts/worker-v1.js";
const MAX_WINDOW = 30 * 60 * 1000;
const id = (value) => typeof value === "string" && value.length === 36 && UUID.test(value);
const version = (value) => Number.isSafeInteger(value) && value > 0;

/**
 * Trusted boundary: platform is read directly from reserved runtime variables;
 * workload/user records are outputs of real trusted signature/session verifiers,
 * never decoded JWTs, request headers, user metadata, or caller-set flags.
 * pin and production exclusions come from the independent operator-controlled
 * preview gate store and verified project inventory, not deploy settings.
 * This predicate is not the adapter or cryptographic verification.
 */
export function exactPreviewPermit({
  operation, platform, pin, production, authRuntime, workload, user, request, now,
} = {}) {
  if (!platform || !pin || !production || !authRuntime || !workload ||
      pin.enabled !== true || pin.isolatedPreviewOnly !== true ||
      platform.VERCEL !== "1" || platform.VERCEL_ENV !== "preview" ||
      typeof platform.VERCEL_URL !== "string" || !VERCEL_HOST.test(platform.VERCEL_URL) ||
      !PROJECT.test(platform.VERCEL_PROJECT_ID ?? "") ||
      !DEPLOYMENT.test(platform.VERCEL_DEPLOYMENT_ID ?? "")) return null;

  const origin = "https://" + platform.VERCEL_URL;
  if (new URL(origin).origin !== origin || pin.previewOrigin !== origin || pin.deploymentId !== platform.VERCEL_DEPLOYMENT_ID ||
      pin.projectId !== platform.VERCEL_PROJECT_ID ||
      !PROJECT.test(production.vercelProjectId ?? "") ||
      !SUPABASE_REF.test(production.supabaseRef ?? "") ||
      pin.projectId === production.vercelProjectId ||
      !SUPABASE_REF.test(pin.supabaseRef ?? "") || pin.supabaseRef === production.supabaseRef ||
      pin.issuer !== "https://" + pin.supabaseRef + ".supabase.co/auth/v1" ||
      authRuntime.apiOrigin !== "https://" + pin.supabaseRef + ".supabase.co" ||
      authRuntime.databaseProjectRef !== pin.supabaseRef) return null;

  if (!version(now) || !version(pin.gateRevision) || !version(pin.expiresAt) ||
      now >= pin.expiresAt || pin.expiresAt - now > MAX_WINDOW ||
      ![pin.pilotId, pin.ownerId, pin.depotId, pin.deviceId].every(id) ||
      workload.kind !== "verified-vercel-function" || workload.environment !== "preview" ||
      workload.projectId !== pin.projectId || workload.deploymentId !== pin.deploymentId ||
      !pin.oidcIssuer || workload.issuer !== pin.oidcIssuer ||
      !pin.oidcAudience || workload.audience !== pin.oidcAudience) return null;

  const scope = {
    pilotId: pin.pilotId, gateRevision: pin.gateRevision, expiresAt: pin.expiresAt,
    projectId: pin.projectId, deploymentId: pin.deploymentId,
    ownerId: pin.ownerId, depotId: pin.depotId, deviceId: pin.deviceId,
    previewOrigin: origin, authIssuer: pin.issuer,
  };

  if (operation === "claim") {
    // No public request route, no user's role claim, no generic service-role credential.
    if (request !== undefined || user !== undefined ||
        workload.privatePrincipal !== "preview-phone-outbox" ||
        workload.privateDatabaseProjectRef !== pin.supabaseRef) return null;
    return Object.freeze(scope);
  }

  if (!request || request.host !== platform.VERCEL_URL ||
      !user || user.kind !== "verified-preview-owner-session" ||
      user.issuer !== pin.issuer || user.ownerId !== pin.ownerId ||
      user.depotId !== pin.depotId || user.deviceId !== pin.deviceId ||
      user.memberKind !== "owner" || user.membershipStatus !== "active" ||
      user.depotStatus !== "active") return null;
  if (operation === "worker" && request.method === "GET" && request.url === origin + WORKER &&
      request.fetchDestination === "serviceworker") return Object.freeze(scope);
  if (operation === "consent" && request.method === "POST" && request.url === origin + "/businesses/" + pin.depotId &&
      request.origin === origin && request.fetchSite === "same-origin") return Object.freeze(scope);
  return null;
}
