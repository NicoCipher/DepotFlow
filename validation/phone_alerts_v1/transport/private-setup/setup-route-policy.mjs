// Pre-launch contract for the setup-only staging copy. This is not a tenant
// session check. The app must still resolve the verified synthetic owner/depot.
const preview = "/_depotflow/phone-alerts/preview";

export function setupRouteKind({ requestTarget, method, origin, contentType, approvedOrigin } = {}) {
  if (typeof requestTarget !== "string" || !requestTarget.startsWith("/") ||
      requestTarget.length > 512 || /[\\%?#\x00-\x20\x7f]/.test(requestTarget)) return null;

  if (method === "GET" || method === "HEAD") {
    if (requestTarget === "/sign-in") return "sign-in-view";
    if (requestTarget === preview) return "signed-preview";
    // Production-built, hashed static assets only. No app-dynamic asset or
    // optimization path; no worker, manifest, database proxy or network redirect.
    if (/^\/_next\/static\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+\.(?:css|js|woff2)$/.test(requestTarget)) {
      return "build-static";
    }
    return null;
  }
  if (method === "POST" && requestTarget === "/sign-in" &&
      typeof approvedOrigin === "string" && origin === approvedOrigin &&
      contentType === "application/x-www-form-urlencoded") {
    // Only an explicit login handler in the staging copy (not a generic
    // Next server-action proxy). Verify body bounds and session server-side.
    return "synthetic-sign-in";
  }
  return null;
}
