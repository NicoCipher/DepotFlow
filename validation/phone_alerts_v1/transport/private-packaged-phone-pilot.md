# Packaged disposable phone pilot proof

Only the existing signed disposable checkout job can use this packaging
entry. Build exact Next standalone, include traced server/static assets
and already-installed Node/psql native libraries, and import the sealed
artifact into that runner's Docker (no registry or mount). The App runs
as UID 65534, no capabilities or privilege gain, read-only root, exact
isolated internal network with no host gateway or published ports.
Inside the child, only fixed peer connections bridge loopback to the
existing synthetic Kong and PostgreSQL. The supervisor alone validates
and equips the child with a private one-use scoped boot frame; no app
or infrastructure token is a Docker argument or environment property.
The narrow signed 3167 gateway uses the protected non-TTY child relay.

Verify one existing stack boot, actual containerized signed App/Auth/PG,
closed routes, one-time device binding, explicit stubbed opt-in and
exact bodyless opt-out, no provider, and one-way cleanup. No real
Android or Codespaces visibility is inferred.

Actual host preflight later: confirm the exact authorized existing
workspace/SHA, creator-only HTTPS 3167 with no alias/additional
forward, included compute/storage with blocked overage, trusted
Docker supervisor with isolated gateway mode, static local Auth/DB
peers and kernel child confinement. Fail before credentials or
enrollment if any scope cannot be verified. Loss of private-port
evidence, deadline or child must stop admitting requests, revoke the
private pin, kill/reap the exact listener and child, scrub private
credential state, remove only disposable resources, and verify the
forward and workspace are stopped.
