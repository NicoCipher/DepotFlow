/**
 * Disposable experiment, not a production store, sender, or Web Push client.
 * State, transitions and transport acknowledgements are synthetic.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEVICES = 8;
const MAX_TRACKED_DRINKS = 16;
const MAX_CLAIMS = 32;
const MAX_ENDPOINT_LENGTH = 400;
const int = (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647;
const id = (value) => typeof value === "string" && UUID.test(value);
const notice = Object.freeze({ title: "DepotFlow", body: "Open DepotFlow to see what needs attention." });

/** A narrow simulated Chrome/FCM egress policy, not a production allowlist. */
export function fixtureAcceptsEndpoint(input) {
  if (typeof input !== "string" || input.length > MAX_ENDPOINT_LENGTH ||
      !/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[A-Za-z0-9_:-]{16,320}$/.test(input)) return false;
  try {
    // Canonical comparison also rejects a trailing newline or normalized URL.
    return new URL(input).href === input;
  } catch {
    return false;
  }
}

function sameScope(a, b) {
  return a.ownerId === b.ownerId && a.depotId === b.depotId;
}

/**
 * @typedef {{ownerId:string,depotId:string}} Scope
 * @typedef {{actorId:string,scope:Scope,deviceId:string,expectedVersion:number}} Intent
 * @typedef {{depotId:string,drinkId:string,revision:number,previous:unknown,current:unknown,
 * crateSize:unknown,returnable:boolean}} StockChange
 * @typedef {{scope:Scope,endpoint:string,version:number}} Binding
 * @typedef {{latest:number,total:number,crateSize:number,episode:number|null}} Ledger
 * @typedef {{state:string,deviceId:string,version:number,scope:Scope,
 * drinkKey:string,episode:number}} Claim
 * @typedef {{
 *  ready?:boolean,mode?:"simulation",
 *  isActiveOwner:(scope:Scope)=>boolean,
 *  verifiesCommittedStock:(event:StockChange)=>boolean,
 *  encryptNotice:(notice:{title:string,body:string})=>Promise<unknown>,
 *  mockSend:(endpoint:string, encrypted:unknown, policy:{redirect:"error", maxRequests:1})=>Promise<boolean>
 * }} Config
 */

/** @param {Config} config */
export function createPrivateAlertRehearsal(config) {
  const enabled = config.ready === true && config.mode === "simulation";
  /** @type {Map<string,Binding>} */
  const bindings = new Map();
  /** @type {Map<string,number>} */
  const versions = new Map();
  /** @type {Map<string,Ledger>} */
  const drinks = new Map();
  /** @type {Claim[]} */
  const claims = [];
  let sending = false;

  /** @param {Scope} scope */
  function active(scope) {
    try {
      return config.isActiveOwner(scope) === true;
    } catch {
      return false;
    }
  }

  /** @param {Intent} intent */
  function authorize(intent) {
    return id(intent.scope.ownerId) && id(intent.scope.depotId) && id(intent.deviceId) &&
      intent.actorId === intent.scope.ownerId && active(intent.scope);
  }

  /** @param {Intent} intent @param {unknown} endpoint */
  function enable(intent, endpoint) {
    if (!enabled) return { status: "off" };
    if (!authorize(intent)) return { status: "denied" };
    if (!fixtureAcceptsEndpoint(endpoint)) return { status: "unsupported-endpoint" };
    const existing = bindings.get(intent.deviceId);
    const version = versions.get(intent.deviceId) ?? 0;
    if (intent.expectedVersion !== version) return { status: "stale-device" };
    if (existing) return { status: "device-already-bound" };
    if (!versions.has(intent.deviceId) && versions.size >= MAX_DEVICES) return { status: "fixture-capacity" };
    if ([...bindings.values()].some(b => b.endpoint === endpoint)) return { status: "device-already-bound" };
    versions.set(intent.deviceId, version + 1);
    bindings.set(intent.deviceId, { scope: { ...intent.scope }, endpoint: String(endpoint), version: version + 1 });
    return { status: "enabled", version: version + 1 };
  }

  /** @param {Intent} intent */
  function disable(intent) {
    if (!enabled) return { status: "off" };
    if (!authorize(intent)) return { status: "denied" };
    const existing = bindings.get(intent.deviceId);
    const version = versions.get(intent.deviceId) ?? 0;
    if (intent.expectedVersion !== version) return { status: "stale-device" };
    if (!existing || !sameScope(existing.scope, intent.scope)) return { status: "not-owned" };
    bindings.delete(intent.deviceId);
    versions.set(intent.deviceId, version + 1);
    // Retain the tombstone so an already stale enable cannot resurrect it.
    return { status: "off", version: version + 1 };
  }

  /** @param {StockChange} event */
  function captureCommittedStock(event) {
    if (!enabled) return { status: "off" };
    if (
      !id(event.depotId) || !id(event.drinkId) || !int(event.revision) || event.revision < 1 ||
      typeof event.previous !== "number" || !int(event.previous) ||
      typeof event.current !== "number" || !int(event.current) ||
      typeof event.crateSize !== "number" || !int(event.crateSize) || event.crateSize < 1 ||
      event.returnable !== true || !verifiedStock(event)
    ) return { status: "stock-unverified" };

    const drinkKey = event.depotId + ":" + event.drinkId;
    const prior = drinks.get(drinkKey);
    if (prior && (event.revision <= prior.latest || prior.total !== event.previous ||
                  prior.crateSize !== event.crateSize)) return { status: "stock-unverified" };
    if (!prior && drinks.size >= MAX_TRACKED_DRINKS) return { status: "fixture-capacity" };
    const crossing = event.previous > event.crateSize && event.current <= event.crateSize;
    const episode = event.current > event.crateSize ? null : crossing ? event.revision : prior?.episode ?? null;
    drinks.set(drinkKey, { latest: event.revision, total: event.current, crateSize: event.crateSize, episode });
    if (!crossing) return { status: "no-crossing" };
    let queued = 0;
    let saturated = false;
    for (const [deviceId, binding] of bindings) {
      if (binding.scope.depotId !== event.depotId || !active(binding.scope)) continue;
      if (claims.length >= MAX_CLAIMS) { saturated = true; break; }
      claims.push({ state: "queued", deviceId, version: binding.version,
        scope: { ...binding.scope }, drinkKey, episode: event.revision });
      queued += 1;
    }
    return { status: queued ? "queued" : saturated ? "fixture-capacity" : "no-eligible-device", queued };
  }

  /** @param {StockChange} event */
  function verifiedStock(event) {
    try { return config.verifiesCommittedStock(event) === true; } catch { return false; }
  }

  /** @param {Claim} claim @returns {Binding | null} */
  function currentBinding(claim) {
    const present = bindings.get(claim.deviceId);
    return present && present.version === claim.version && sameScope(present.scope, claim.scope) &&
      drinks.get(claim.drinkKey)?.episode === claim.episode && active(claim.scope) &&
      fixtureAcceptsEndpoint(present.endpoint) ? present : null;
  }

  async function dispatchOne() {
    if (!enabled) return { status: "off" };
    if (sending) return { status: "busy" };
    const claim = claims.find(item => item.state === "queued");
    if (!claim) return { status: "no-work" };
    if (!currentBinding(claim)) {
      claim.state = "cancelled";
      return { status: "cancelled-before-send" };
    }
    // One synthetic reservation before any encryption; never reset a claim.
    claim.state = "reserved";
    sending = true;
    try {
      const encrypted = await config.encryptNotice(notice);
      if (encrypted === null || encrypted === undefined) throw new Error("fixture encryption refused");
      const binding = currentBinding(claim);
      if (!binding) {
        claim.state = "cancelled";
        return { status: "cancelled-before-send" };
      }
      // No await between the final consent check, this attempted transition,
      // and transport invocation. An unacknowledged attempt is not retried.
      claim.state = "attempted";
      const acknowledged = await config.mockSend(binding.endpoint, encrypted, {
        redirect: "error", maxRequests: 1,
      });
      claim.state = acknowledged === true ? "acknowledged" : "uncertain";
      return { status: claim.state };
    } catch {
      claim.state = claim.state === "attempted" ? "uncertain" : "cancelled";
      return { status: claim.state === "uncertain" ? "uncertain" : "cancelled-before-send" };
    } finally {
      sending = false;
    }
  }

  return { enable, disable, captureCommittedStock, dispatchOne };
}
