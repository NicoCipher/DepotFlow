// Fixture-only adapter contract. Never imported from the app or a deployed worker.
import { createPushTransport } from "./web-push-transport.mjs";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validId = (value) => typeof value === "string" && value.length === 36 && UUID.test(value);
const MAX_PILOT_MS = 30 * 60 * 1000;

function fixtureOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".invalid") &&
      url.port === "" && url.origin === value;
  } catch {
    return false;
  }
}

export function createIsolatedPilotDispatch({ config, durable, loadVapid, requestDouble, now = Date.now } = {}) {
  // Production and real preview URLs cannot open this bridge. An eventual
  // production-shaped deployment needs a separately reviewed adapter.
  if (!config || config.mode !== "signed-fixture" || config.enabled !== true ||
      !fixtureOrigin(config.previewOrigin) || !fixtureOrigin(config.authOrigin) ||
      config.previewOrigin === config.authOrigin ||
      ![config.pilotId, config.ownerId, config.depotId, config.deviceId].every(validId) ||
      !Number.isSafeInteger(config.gateRevision) || config.gateRevision < 1 ||
      !Number.isSafeInteger(config.expiresAt) ||
      typeof durable?.readScopedPending !== "function" ||
      typeof durable?.consumeScopedIfCurrent !== "function" ||
      typeof requestDouble !== "function" || typeof loadVapid !== "function") {
    return async () => ({ status: "disabled" });
  }
  const scope = Object.freeze({
    pilotId: config.pilotId, ownerId: config.ownerId, depotId: config.depotId, deviceId: config.deviceId,
    previewOrigin: config.previewOrigin, authOrigin: config.authOrigin,
    gateRevision: config.gateRevision, expiresAt: config.expiresAt,
  });
  function withinWindow() {
    const time = now();
    return Number.isSafeInteger(time) && time > 0 && time < scope.expiresAt &&
      scope.expiresAt - time <= MAX_PILOT_MS;
  }
  return createPushTransport({
    enabled: true,
    request: requestDouble,
    loadVapid,
    readPending: async (workId) => {
      if (!withinWindow()) return null;
      const work = await durable.readScopedPending(workId, scope);
      if (!work || work.ownerId !== scope.ownerId || work.depotId !== scope.depotId ||
          work.deviceId !== scope.deviceId || work.pilotId !== scope.pilotId ||
          work.gateRevision !== scope.gateRevision ||
          work.endpoint !== "https://fcm.googleapis.com/fcm/send/fixture-not-an-actual-token") return null;
      return work;
    },
    consumeIfCurrent: (fence) => {
      if (!withinWindow()) return false;
      // Gate, expiry, signed scope attestation, binding, membership/consent,
      // and one-attempt outbox must be rechecked together under this
      // adapter's durable commit, not separate application reads.
      return durable.consumeScopedIfCurrent(fence, scope);
    },
  });
}
