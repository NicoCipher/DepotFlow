# Dormant Web Push transport candidate

This private, unimported Node module stages the next boundary after #427's
durable claims and #428's signed localhost flow. It is outside the app and
has no route, configuration binding, scheduler, caller, or production
dependency. Running these tests never contacts a push service. npm is
only used to retrieve the isolated, integrity-pinned test dependencies.

- It uses [upstream @block65/webcrypto-web-push 2.0.0](https://github.com/block65/webcrypto-web-push/releases/tag/v2.0.0),
  MIT and Node ≥22, for WebCrypto [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)
  encryption and [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292) VAPID.
  Its builder returns bytes/headers and performs no HTTP. Compared with
  [web-push 3.6.7](https://github.com/web-push-libs/web-push/blob/v3.6.7/package.json),
  this path avoids the larger runtime dependency set and proxy/legacy APIs.
  The separately pinned independent http_ece decryptor is development-test only.
- A future private sender accepts only a committed outbox work ID. It reads
  the exact authorized private snapshot, encrypts one generic payload, then
  must recheck and consume the exact owner/depot/device/episode and consent,
  authority and binding revisions under a durable commit. No send is allowed
  on unknown commit, and a worker cannot reset a consumed right. Changes
  during preparation are held. #427 tests database locking and #428 verifies
  the signed app path; this package's test adapter is not the deployed store.
- Only the canonical Chromium/FCM HTTPS origin and scoped subscription path
  are candidates. The Node TLS POST uses no shared/proxy agent, no redirects
  or retries, a 60-second provider TTL and a 5-second local deadline. Other
  endpoints are held, not guessed from a UA/browser name. Chrome documents
  [FCM origin interoperability](https://developer.chrome.com/blog/web-push-interop-wins);
  the exact owner's device endpoint and platform egress remain unverified.
- A 201 response is acceptance, not delivery. 404 and 410 are definitive
  endpoint-revocation candidates; a later private reconciler must match the
  same binding version before changing consent or deleting endpoint data.
  Unexpected or ambiguous replies remain consumed. No provider reply body,
  token, key, or exception is returned or logged. Opt-out stops new work
  before claim and cannot recall an already authorized/in-flight provider POST.

No production VAPID key, encrypted endpoint store, egress policy, live use,
provider call, or device test exists here. Review durable production epochs/
rotation, endpoint ownership and secrets, stock event coverage/expiration,
worker orchestration and egress under explicit separate approval before
requesting a private closed-app Android pilot and verifying opt-out.
