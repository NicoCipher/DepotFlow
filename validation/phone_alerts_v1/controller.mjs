/**
 * Disposable controller for the phone-alert UI. It has no browser globals,
 * transport, DB or live caller. Fake adapters are the only callers.
 */
export const PHONE_WORKER_SCOPE = "/_depotflow/phone-alerts/v1/";
export const PHONE_WORKER_PATH = PHONE_WORKER_SCOPE + "worker-v1.js";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {unknown} value */
const id = (value) => typeof value === "string" && UUID.test(value);

/**
 * @typedef {{ownerId: string, depotId: string}} Scope
 * @typedef {{ownerId: string, depotId: string, memberKind: string, businessStatus: string}|null} Authority
 * @typedef {{unsubscribe(): Promise<boolean>}} Handle
 * @typedef {{
 *  scopePath: string, workerPath: string, active: boolean,
 *  getSubscription(): Promise<Handle|null>,
 *  subscribe(options: {userVisibleOnly: true}): Promise<Handle>,
 * }} Worker
 * @typedef {{
 *  getCapabilities(): {secure: boolean, notifications: boolean, serviceWorker: boolean, push: boolean},
 *  isGestureActive(): boolean,
 *  getPermission(): "default" | "granted" | "denied",
 *  requestPermission(): Promise<"default" | "granted" | "denied">,
 *  getWorker(): Promise<Worker|null>,
 *  prepareWorker(path: string, scope: string): Promise<Worker>,
 * }} FakeDevice
 * @typedef {{
 *  owns(scope: Scope, handle: Handle): Promise<boolean>,
 *  enroll(scope: Scope, handle: Handle): Promise<boolean>,
 *  revoke(scope: Scope, handle: Handle): Promise<boolean>,
 * }} FakeEnrollment
 * @typedef {{
 *  scope: Scope, mode?: "simulation", ready?: boolean,
 *  verifyOwner(): Promise<Authority>, device: FakeDevice, enrollment: FakeEnrollment,
 * }} PreviewConfig
 */

/** @param {Worker|null} worker */
const matchingWorker = (worker) => worker !== null &&
  worker.scopePath === PHONE_WORKER_SCOPE && worker.workerPath === PHONE_WORKER_PATH;

/** @param {PreviewConfig} config */
export function createPhoneAlertsPreview(config) {
  // Pin the originally verified identity, not mutable UI data.
  const scope = Object.freeze({ ownerId: config.scope.ownerId, depotId: config.scope.depotId });
  const enabled = config.ready === true && config.mode === "simulation" &&
    id(scope.ownerId) && id(scope.depotId);
  const { device, enrollment } = config;
  let busy = false;
  let state = enabled ? "not-enabled" : "unavailable";

  async function allowed() {
    const proof = await config.verifyOwner();
    return proof?.ownerId === scope.ownerId && proof.depotId === scope.depotId &&
      proof.memberKind === "owner" && proof.businessStatus === "active";
  }

  /** @param {Handle} handle @param {Worker} worker */
  async function unsubscribeIfCurrent(handle, worker) {
    // The caller has proved ownership or created this handle itself. An
    // intervening replacement is not ours to unsubscribe.
    try {
      if (await worker.getSubscription() !== handle) return false;
      return await handle.unsubscribe() === true && await worker.getSubscription() === null;
    } catch {
      return false;
    }
  }

  /** @param {"enable"|"disable"} action @param {unknown} gesture */
  async function perform(action, gesture) {
    if (!enabled || (action !== "enable" && action !== "disable")) return state;
    if (busy) return "busy";
    if (gesture !== true) return "tap-again";
    busy = true;
    try {
      if (!await allowed()) return state = "owner-required";
      const support = device.getCapabilities();
      if (support.secure !== true || support.notifications !== true ||
          support.serviceWorker !== true || support.push !== true) return state = "unsupported";

      if (action === "disable") {
        // No registration or permission prompt is triggered by opting out.
        const worker = await device.getWorker();
        if (worker === null) return state = "off";
        if (!matchingWorker(worker) || worker.active !== true) return state = "uncertain";
        const handle = await worker.getSubscription();
        if (!handle) return state = "off";
        if (!await enrollment.owns(scope, handle)) return state = "other-binding";
        if (!await allowed()) return state = "owner-required";
        const revoked = await Promise.resolve().then(() => enrollment.revoke(scope, handle)).catch(() => false);
        const unsubscribed = await unsubscribeIfCurrent(handle, worker);
        return state = revoked === true && unsubscribed ? "off" : "uncertain";
      }

      const permission = device.getPermission();
      if (permission === "denied") return state = "blocked";
      if (permission !== "default" && permission !== "granted") return state = "uncertain";
      let worker = await device.getWorker();
      if (worker !== null && !matchingWorker(worker)) return state = "other-binding";
      const existing = worker?.active === true ? await worker.getSubscription() : null;
      if (existing) {
        if (!await enrollment.owns(scope, existing)) return state = "other-binding";
        if (!await allowed()) return state = "owner-required";
        return state = permission === "granted" ? "enabled" : "uncertain";
      }
      if (!device.isGestureActive()) return state = "tap-again";
      if (permission === "default") {
        if (!await allowed()) return state = "owner-required";
        if (!device.isGestureActive()) return state = "tap-again";
        const answer = await device.requestPermission();
        if (answer !== "granted") return state = answer === "denied" ? "blocked" : "tap-again";
      }
      if (!await allowed()) return state = "owner-required";
      if (worker === null) worker = await device.prepareWorker(PHONE_WORKER_PATH, PHONE_WORKER_SCOPE);
      if (!matchingWorker(worker)) return state = "other-binding";
      if (worker.active !== true) return state = "tap-again";
      // A sibling page/device flow may have bound this worker during setup.
      // Refuse to adopt it; have the owner retry so ownership is checked afresh.
      if (await worker.getSubscription() !== null) return state = "tap-again";
      if (!await allowed()) return state = "owner-required";
      if (!device.isGestureActive()) return state = "tap-again";
      const handle = await worker.subscribe({ userVisibleOnly: true });
      try {
        if (await allowed() && await enrollment.enroll(scope, handle) === true) return state = "enabled";
      } catch {
        // Cleanup below. An ambiguous acknowledgement is not "enabled".
      }
      return state = await unsubscribeIfCurrent(handle, worker) ? "not-enabled" : "uncertain";
    } catch {
      return state = "uncertain";
    } finally {
      busy = false;
    }
  }

  return { state: () => state, perform };
}
