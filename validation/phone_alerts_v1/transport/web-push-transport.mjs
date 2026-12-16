// Private, server-only candidate. No app, job, route, or deployed caller imports it.
import { request as httpsRequest } from "node:https";
import { buildPushPayload } from "@block65/webcrypto-web-push";
import { isPrivatePilotContactMode,isPrivatePilotVapidSubject } from "./private-pilot-vapid-contact.mjs";

const HOST = "fcm.googleapis.com";
const ORIGIN = "https://" + HOST;
const TTL = 60;
const TIMEOUT_MS = 5000;
const PAYLOAD = Object.freeze({
  title: "DepotFlow",
  body: "Open DepotFlow to see what needs attention.",
  path: "/businesses",
});
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const VERSION = (value) => Number.isSafeInteger(value) && value > 0;

const status = (name) => ({ status: name });

function allowedEndpoint(endpoint) {
  if (typeof endpoint !== "string" ||
      !/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[A-Za-z0-9_:-]{16,320}$/.test(endpoint)) return null;
  const url = new URL(endpoint);
  return url.href === endpoint && url.origin === ORIGIN ? url : null;
}

function canonicalKey(value, bytes, uncompressed = false) {
  if (typeof value !== "string" || value.length > 88 || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === bytes && decoded.toString("base64url") === value &&
    (!uncompressed || decoded[0] === 4);
}

function exactFence(work, workId) {
  if (!work || work.workId !== workId ||
      ![work.ownerId, work.depotId, work.deviceId, work.episodeId].every(
        value => typeof value === "string" && value.length === 36 && UUID.test(value)
      ) ||
      ![work.authorityRevision, work.consentRevision, work.bindingRevision].every(VERSION)) return null;
  return Object.freeze({
    workId, ownerId: work.ownerId, depotId: work.depotId, deviceId: work.deviceId, episodeId: work.episodeId,
    authorityRevision: work.authorityRevision, consentRevision: work.consentRevision, bindingRevision: work.bindingRevision,
  });
}

async function prepare(endpoint, keys, vapid, contactMode) {
  if (!keys || !canonicalKey(keys.p256dh, 65, true) || !canonicalKey(keys.auth, 16) ||
      !vapid || !canonicalKey(vapid.publicKey, 65, true) || !canonicalKey(vapid.privateKey, 32) ||
      !isPrivatePilotVapidSubject(vapid.subject,contactMode)) return null;
  const payload = await buildPushPayload(
    { data: PAYLOAD, options: { ttl: TTL, urgency: "normal" } },
    { endpoint: endpoint.href, expirationTime: null, keys: { p256dh: keys.p256dh, auth: keys.auth } },
    { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
  );
  const h = payload.headers;
  if (payload.method !== "post" || !(payload.body instanceof Uint8Array) ||
      payload.body.byteLength < 1 || payload.body.byteLength > 4096 ||
      h.ttl !== String(TTL) || h.urgency !== "normal" || h["content-encoding"] !== "aes128gcm" ||
      h["content-type"] !== "application/octet-stream" ||
      h["content-length"] !== String(payload.body.byteLength) ||
      typeof h.authorization !== "string" || h.authorization.length > 1100 ||
      !/^vapid t=[A-Za-z0-9_.-]+, k=[A-Za-z0-9_-]+$/.test(h.authorization) ||
      /[\r\n]/.test(h.authorization)) return null;

  return {
    path: endpoint.pathname,
    body: Buffer.from(payload.body),
    headers: {
      "content-encoding": "aes128gcm", "content-length": String(payload.body.byteLength),
      "content-type": "application/octet-stream", ttl: String(TTL),
      urgency: "normal", authorization: h.authorization,
    },
  };
}

function sendDirectlyOnce(prepared, request) {
  return new Promise(resolve => {
    try {
      // No URL constructor takes caller input here, no proxy/redirect handler,
      // and no shared/global agent or socket retry.
      const requestHandle = request({
        protocol: "https:", hostname: HOST, port: 443, servername: HOST, method: "POST",
        path: prepared.path, headers: prepared.headers, agent: false,
        rejectUnauthorized: true, signal: AbortSignal.timeout(TIMEOUT_MS),
      }, response => {
        const code = response.statusCode;
        if (code === 201) resolve(status("accepted"));
        else if (code === 404 || code === 410) resolve(status("endpoint-revoked"));
        else resolve(status("uncertain-consumed"));
        // No response body, Location, token or keys are surfaced or logged.
        response.on("error", () => {});
        response.destroy();
      });
      requestHandle.once("error", () => resolve(status("uncertain-consumed")));
      requestHandle.end(prepared.body);
    } catch {
      resolve(status("uncertain-consumed"));
    }
  });
}

/**
 * The worker only accepts an opaque outbox work ID, never an endpoint/payload
 * from a caller. Its private durable adapter must read the existing committed
 * pending work and then consume the exact fence under current owner/depot,
 * membership, device binding, consent and stock-episode authority. Return true
 * only after a successful durable commit. Unknown commit is not permission.
 */
export function createPushTransport({
  enabled = false, contactMode, readPending, loadVapid, consumeIfCurrent, request = httpsRequest,
} = {}) {
  return async function dispatch(workId) {
    if (enabled !== true || !isPrivatePilotContactMode(contactMode)) return status("disabled");
    if (typeof workId !== "string" || workId.length !== 36 || !UUID.test(workId)) return status("held");

    let fence;
    let prepared;
    try {
      const work = await readPending(workId);
      fence = exactFence(work, workId);
      if (!fence) return status("held");
      const endpoint = allowedEndpoint(work.endpoint);
      if (!endpoint) return status("held");
      const keys = { p256dh: work.keys?.p256dh, auth: work.keys?.auth };
      prepared = await prepare(endpoint, keys, await loadVapid(), contactMode);
    } catch {
      // No private material escapes via a library/adapter exception.
      return status("held");
    }
    if (!prepared) return status("held");
    try {
      // Last shared authorization check after encryption, immediately before
      // transport. Competing workers consider the consumed right terminal.
      if (await consumeIfCurrent(fence) !== true) return status("held");
    } catch {
      return status("uncertain-claim");
    }
    return sendDirectlyOnce(prepared, request);
  };
}
