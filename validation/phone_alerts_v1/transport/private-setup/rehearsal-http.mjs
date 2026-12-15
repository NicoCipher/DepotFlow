// Used only in a short-lived, creator-private synthetic setup. No HTTP socket,
// cookie values, or service worker are created by this module itself.
import { setupRouteKind } from "./setup-route-policy.mjs";
import { signedSetupPreview } from "./signed-setup-preview.mjs";

const path = "/_depotflow/phone-alerts/preview";
const syntheticEmail = /^android-[a-f0-9-]{36}@example[.]test$/;
const maxBody = 2048;
const css = "body{font:16px system-ui;background:#faf9f4;color:#143c30;margin:0}main{max-width:26rem;padding:2rem 1.25rem;margin:auto}label,input,button{display:block}input,button{box-sizing:border-box;width:100%;font:inherit;min-height:2.8rem;margin:.4rem 0 1rem}button{border:0;border-radius:.6rem;background:#e5f170;color:#163328;font-weight:700}";
const html = (content) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DepotFlow | Phone alerts</title><style>${css}</style><main><strong>DepotFlow</strong>${content}</main></html>`;
const login = html('<h1>Test depot sign-in</h1><form method="post" action="/sign-in"><label for="email">Test email</label><input id="email" name="email" type="email" autocomplete="off" required><label for="password">Test password</label><input id="password" name="password" type="password" autocomplete="off" required><button>Sign in</button></form>');
const signed = html('<h1>Phone alerts</h1><p>Test depot</p><p>Setup only. No alerts will be sent.</p>');
const headers = Object.freeze({
  "cache-control": "private, no-store",
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "permissions-policy": "camera=(),microphone=(),geolocation=(),push=()",
  // A no-referrer form response makes Chromium send Origin: null on navigation.
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
});
const reply = (status, body, more = {}) => ({status, body, headers: {...headers,...more}});
const stop = () => reply(404,"Not available");

function credentials(body, email) {
  if (typeof body !== "string" || Buffer.byteLength(body) > maxBody || !syntheticEmail.test(email ?? "")) return null;
  const params = [...new URLSearchParams(body)];
  const values = new Map(params);
  const password = values.get("password");
  return params.length === 2 && values.size === 2 && values.get("email") === email &&
    typeof password === "string" && password.length >= 16 && password.length <= 128
    ? {email,password} : null;
}

// For deployment, verifyLease must confirm the expiring launcher pin and the
// creator-only outer route, not treat these request headers as authentication.
// createSession is the server-side SDK with secure host-only cookies, fixed
// loopback API and request-local buffered cookies; no keys sent to browser.
export async function setupResponse({ req, runtime, verifyLease, createSession, loadPin, testEmail }) {
  try {
    if (typeof runtime?.origin !== "string" || req.host !== new URL(runtime.origin).host ||
        !await verifyLease()) return stop();
    const route = setupRouteKind({...req, approvedOrigin:runtime.origin});
    if (route === "sign-in-view") return reply(200, req.method === "HEAD" ? "" : login);
    if (route !== "synthetic-sign-in" && route !== "signed-preview") return stop();
    const form = route === "synthetic-sign-in" ? credentials(req.body,testEmail) : null;
    if (route === "synthetic-sign-in" && !form) return reply(403,"Sign-in unavailable");
    const {client, commitCookies} = createSession(req);
    if (form) {
      const loginResult = await client.auth.signInWithPassword(form);
      if (!loginResult || loginResult.error) return reply(403,"Sign-in unavailable");
    }
    const permitted = await signedSetupPreview({runtime,loadPin,client});
    if (!permitted || !await verifyLease()) return stop();
    const setCookie = commitCookies();
    const cookies = setCookie.length ? {"set-cookie":setCookie} : {};
    return form ? reply(303,"",{...cookies,location:path})
      : reply(200,req.method === "HEAD" ? "" : signed,cookies);
  } catch {
    return stop();
  }
}
