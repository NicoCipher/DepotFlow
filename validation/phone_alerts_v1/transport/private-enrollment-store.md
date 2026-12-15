# Phone enrollment private store: staged disposable proof

The checked-in provider still returns off. This adds a narrow SQL candidate
outside migrations, not an app or production grant change. A trusted operator
must independently pin one immutable deployment, exact origin, separate Auth
issuer/database, verified workload login and expiry. SQL uses the actual
database session login plus that pin and the signed application actor, active
owner/depot, prebound hashed device proof, and consent revision. It does not
verify a Vercel JWT or issue a real device cookie. Those dependencies remain
unavailable in the disposable runner.

The synthetic fixture grants only the two private entry functions to its
ephemeral restricted PostgreSQL login. Another executable login without a
matching pin cannot read or update the enrollment. No browser, anonymous, or
generic service-role grants. No table access. Neither PostgreSQL scope status nor
app action returns endpoint/keys/ciphertext. The fixture encrypts the
subscription using disposable AES-256-GCM with exact owner/depot/device/
deployment associated data and stores only that ciphertext and a private
endpoint fingerprint. Opt-out atomically increments consent revision and
clears ciphertext, retains fingerprint to avoid unknown adoption, and never
sends. A stale opt-out or foreign login stays held. Outbox/claim ordering is
separately proven by #427; this does not add a sender or duplicate that work.

Disposable CI takes #440's actual signed Next worker/actions/controls through
on/off with browser permission and subscription stubs; only the store
changes from in-memory to real PostgreSQL. A private pin close hides the route
again. Tests do not prove hosted attestation, key custody/rotation, durable
session revocation integration, real enrollment, or Android delivery.

The signed enrollment write uses a private bounded same-origin POST because
development Server Action traces can print arguments. No subscription bytes
are returned. The separate opt-out action has only the depot scope and never
accepts device credentials. The staged database caps ciphertext with
`octet_length`; PostgreSQL regex quantifier bounds cannot enforce 4096.

The private device bootstrap is independent of opt-in. The operator pre-seeds
one exact owner, depot, device, workload pin and expiring ticket hash. A fresh
signed same-origin POST may redeem only that ticket before the browser can see
the controls. The ticket is submitted in bounded request body, never in a URL.
PostgreSQL locks and rechecks the pin, owner membership and ticket, atomically
consumes the hash and installs a fresh proof hash. The 204 response sets only the
short-lived host-only Secure HttpOnly SameSite=Strict device cookie. Replays
stay closed, including a lost reply, which requires a new operator pilot. No
worker registration, permission prompt or subscribe runs while binding.
The disposable runtime uses its existing approved test fixture login and
operator-side seeded ticket; actual Codespaces workload attestation remains
external and unwired. The normal provider still returns off.
