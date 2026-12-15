# Private Android enrollment ingress boundary

This is a hold, not a deployed gateway. Never repurpose the setup-only
listener or pass through generic Next actions. The eventual review needs
an independent, short-lived signed admission receipt whose verification
key is supplied out of band and not editable by application code. It
must pin the numeric GitHub creator/repository identities, exact existing
workspace identity, reviewed immutable checkout and process/build digest,
the sole creator-private HTTPS 3167 origin, and the expiry and quota guard.
Bind the receipt to a fresh challenge from the isolated application process
and to its dedicated database login and isolated Auth issuer/instance.
The operator confirms these outside the deployed application; a Codespaces
GitHub token authenticates the *user*, not the running app. A synthetic
test receipt, client Host header or environment string cannot satisfy
the real gate. Lease evidence must be revocable, cannot be renewed by
traffic, and must cause scope revocation and process/port shutdown.

On the admitted same origin: provide one narrow synthetic owner login
(never relay a generic Next sign-in Server Action); one exact active-depot
Home read; required built static assets only; the exact signed worker GET,
one-time device binding POST, enrollment POST and bodyless enrollment
DELETE. Reject all other application routes and methods, generic Home
POST, cross-origin requests and proxy aliases. No sender, stock sync or
service-role exception. Only the operator may provision the disposable
database login and per-lease key material. Never log the login body,
cookie or subscription data. Browser enrollment may happen only after an
explicit tap and requires separate device permission; the no-provider
synthetic test does not perform that step.

Current code-side progress: Turn off no longer needs the general Depot
Home Server Action transport. There is still no gateway or real external
attestation; the checked-in enrollment adapter remains default-off.
