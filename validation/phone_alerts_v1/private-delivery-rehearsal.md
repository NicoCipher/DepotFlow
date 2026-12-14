# Private phone-alert delivery boundary (disposable)

This is a separate mock-only follow-up to the #425 device and worker
preview. It is not an app route, database schema, queue or Web Push
client. It cannot run from Home, checkout, a schedule, or a service worker.
Its only send function is an injected synthetic callback in tests.

The proof checks an exact actor/owner/depot and a versioned device
enrollment; a tombstone blocks stale enablement after opt-out and an
endpoint cannot be simultaneously linked elsewhere. The fixture permits
only a canonical, length-capped Chrome-like HTTPS endpoint shape and
requires an error-on-redirect policy with at most one transport invocation
per dispatch. These are fixture rules, not verified production egress
coverage. URL parsing alone is not a production SSRF or DNS-rebinding
defense; use approved private egress and never honor redirects or
arbitrary hosts. No endpoint/key is logged, surfaced by status, or written
as live data. The non-sensitive test addresses only exercise validation.

A stock event counts only with a verified committed previous/current
quantity and matching returnable pack size. A measurable crossing from
above one crate down to or below one opens an episode; a recent low
observation is not another crossing. A verified above-threshold reading
is the only re-arm. This proof has no trigger; a production port must
enumerate and cover committed checkout, purchase and adjustment paths.
A Home read cannot queue an event.

A queued device is reserved before mock encryption. Immediately before
mock transport, it checks current membership, exact consent version,
endpoint, and the current stock episode again. Opt-out or verified
recovery during encryption suppresses transport. A claimed transport
with an unknown reply is never repeated. Opt-out cannot recall a request
already attempted. Fixtures cover wrong owner/depot, cross-device
conflict, stale enable/disable, revocation, replayed or missing count,
confirmed recovery, and bounded one-attempt dispatch.

This only demonstrates in-memory ordering, not database isolation or
external idempotency. A real rollout needs an approved private durable
owner/depot/subscription store, atomic shared reservation and consent/check
ordering across processes, bounded outbox and expiration/cleanup, a
verified egress path and Chrome endpoint policy, server-held VAPID
credentials/encryption, and a no-secrets rendering policy. A provider
acknowledgement does not prove a lock-screen display. Actual proof is
one explicitly authorized harmless delivery to the owner's physical
Android device with DepotFlow closed, followed by opt-out and no
subsequent delivery. No live subscription, key, scheduler or delivery
was created by this draft.
