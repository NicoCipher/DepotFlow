# Private Android enrollment ingress boundary

This is a hold, not a deployed gateway. Never repurpose the setup-only
listener or pass through generic Next actions. Platform evidence and
workload evidence are distinct:

- The operator must independently verify exact existing GitHub workspace,
  numeric creator/repository identity, the sole creator-private HTTPS
  3167 origin, short deadline and included quota. Codespaces' GitHub
  token authenticates the user, not the process serving the app.
- A trusted launcher can be the independent workload authority for a
  disposable local pilot; an external issuer is not required in that
  threat model. Pin the immutable checkout/build, start a nonprivileged
  process without the operator's token, sudo, Docker socket or shared
  control files, and bind a one-use nonce on private inherited IPC to the
  exact child/listener lifetime (kernel-backed peer identity, not just a
  PID string or Host header). Only an operator-controlled process may
  install the short-lived pin for that workload's restricted database
  login and isolated Auth issuer/DB. The app cannot award or renew its
  own lease. Port-evidence loss, deadline, or child death must revoke the
  pin and close the listener before another request. Do not claim this
  from the current Codespace image without proving the isolation.
- For a hosted, independently administered preview, #431 instead
  requires verified Vercel function OIDC exact deployment/project,
  issuer/audience and a separate hosted Supabase project. An operator
  signed receipt may bind review/scope to a verified process but cannot
  replace the process boundary. No verified zero-cost separate hosted
  Auth/database is available in this setup.

On admitted same origin: one narrow synthetic owner login (not a generic
Next sign-in action), one exact active-depot Home read, built static
assets only, signed worker GET, one-time device binding POST, enrollment
POST and bodyless enrollment DELETE. Reject other routes/methods, generic
Home POST, cross-origin requests and aliases. Neither application-set
cookies nor login/subscription bodies belong in proxy logs. No sender,
stock sync or service-role exception. Test creator-private access and
one-way shutdown before real device enrollment; only an explicit tap
may request permission. Disposable CI uses no push provider.

Turn off no longer needs the general Depot Home Server Action transport.
The narrow synthetic login bridge, reviewed process binding and gateway
are still absent; the checked-in enrollment adapter remains default-off.
