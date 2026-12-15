// Intended for the isolated staging server only, never imported by an app client.
// loadPin reads a launcher-owned pin outside the request, and client must be
// constructed with the rehearsal's local server Auth/DB, not a caller's URL.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxLease = 30 * 60_000;
const exactApi = "http://127.0.0.1:54321";

function validPin(pin, origin, apiOrigin, deploymentSha, now) {
  return pin?.purpose === "depotflow-android-setup-only" &&
    typeof origin === "string" && /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(origin) &&
    pin.origin === origin &&
    /^[a-f0-9]{40}$/.test(deploymentSha ?? "") && pin.sourceSha === deploymentSha &&
    typeof pin.ownerId === "string" && uuid.test(pin.ownerId) &&
    typeof pin.depotId === "string" && uuid.test(pin.depotId) &&
    apiOrigin === exactApi && pin.apiOrigin === exactApi &&
    Number.isSafeInteger(now) && Number.isSafeInteger(pin.issuedAt) && Number.isSafeInteger(pin.expiresAt) &&
    pin.issuedAt <= now && now < pin.expiresAt && pin.expiresAt - pin.issuedAt <= maxLease;
}

export async function signedSetupPreview({ loadPin, runtime, client, clock = Date.now }) {
  const { origin, apiOrigin, deploymentSha } = runtime ?? {};
  try {
    const pin = await loadPin();
    if (!validPin(pin, origin, apiOrigin, deploymentSha, clock())) return null;
    const auth = await client.auth.getUser();
    if (auth?.error || auth?.data?.user?.id !== pin.ownerId) return null;
    const memberships = await client.rpc("list_my_businesses_for_setup");
    if (memberships?.error || !Array.isArray(memberships?.data) || memberships.data.length !== 1) return null;
    const member = memberships.data[0];
    if (member?.business_id !== pin.depotId || member.member_kind !== "owner" ||
        member.business_status !== "active") return null;
    const freshPin = await loadPin();
    if (!validPin(freshPin, origin, apiOrigin, deploymentSha, clock()) ||
        freshPin.ownerId !== pin.ownerId || freshPin.depotId !== pin.depotId ||
        freshPin.issuedAt !== pin.issuedAt || freshPin.expiresAt !== pin.expiresAt) return null;
    // No secrets, owner names, membership rows or stock values reach the view.
    // There is no permission gesture or subscription/sender in this stage.
    return Object.freeze({ title: "Phone alerts", depot: "Test depot", state: "setup-only" });
  } catch {
    return null;
  }
}
