# One-device DepotFlow Android pilot, not authorized or enabled

## Exact scope

One invited owner, one synthetic depot, one Chrome Android browser profile,
one approved protected HTTPS preview deployment, one isolated auth/database
project, and one harmless test event. No live DepotFlow data, accounts,
sessions, customer names, inventory details, or real stock automation. No new
client inbox, daily alert, recurring worker, scheduled job, or wider release.

This stack's app surface (#428) is explicitly development/loopback/CI-only.
The adapter here is stricter still: synthetic hosts and a fake endpoint only.
Do not relax those guards to deploy it. The next reviewed implementation must
supply a private preview-only adapter, evaluated independently in each
enrollment and sender transaction, and no-op in production and unconfigured
previews. Exact hosted preview + Android reachability are not yet verified.

## Enrollment and one test, after separate approval

1. Identify an exact protected preview deployment and isolated auth/DB
   project. Confirm the Android owner can first pass deployment protection
   using their own account, and then separately sign in to a synthetic
   DepotFlow owner invited only to the test depot. Preview app cookies are
   host-only on the dedicated preview origin, with separate project/key
   namespace, Auth issuer/keys and exact HTTPS callback URL allowlist. Do not
   reuse production credentials, cookies, database data, auth project, JWT,
   domain, service role or a protection bypass link. Do not relax protection
   if the physical phone cannot reach the intended preview.
2. Server-side require a freshly verified owner session and exact current
   active test-depot membership, exact enrolled device binding, current
   expiring pilot gate and explicit owner consent before enrollment. Initially
   there is no binding; bind an opaque device reference to the verified
   subscription on the same signed owner/depot only. A browser click on
   **Enable phone alerts** is the only permission/subscription gesture.
   Keep the stable same-origin worker scope from #425, version the script
   filename, disable caching/fetch interception and verify the Android browser
   receives JavaScript over HTTPS, not a deployment-protection sign-in page.
   If the first gesture expires while the worker activates, require a fresh tap.
   Unsupported browser, blocked permission, foreign device, stale confirmation
   or unknown binding keeps delivery off. No automatic prompt or re-enrollment.
3. Store the exact subscription/endpoint and crypto keys in private server-
   only storage linked to the opaque binding. Only a signed narrow consent
   action and private worker adapter access the corresponding state; no
   exposed subscription table, privileged public RPC, browser sender, echoed
   endpoint, raw credential or shared admin key. Reuse #427 ordering:
   the final transaction locks the pilot gate and exact owner/depot membership,
   authority, consent/binding revision, and single pending event together;
   rechecks expiry, exact work scope, then consumes one attempt. A provider
   request is allowed only after known commit. Unknown is terminal/no resend.
4. After explicit permission for this single actual send, the user arms the
   named Android profile, closes the DepotFlow tab/PWA normally (not Android
   Force stop), locks the phone, and confirms readiness. An authenticated
   operator consumes the single manual synthetic outbox event; no stock event
   or background scheduler. Payload is the same fixed generic DepotFlow
   message and /businesses signed destination as #425/#429. The click must
   open the same preview origin, not production, and recheck membership.
   Record only the one consumed claim, provider response class, and whether
   the owner actually saw a single OS notification while the app was closed.
   A 201 or an open preview page is not that evidence. Do not retry a missing
   or uncertain result under the same approval.
5. Owner reopens the signed preview and clicks **Turn off phone alerts**.
   Verify the scoped consent tombstone and zero new transport invocations
   for a second synthetic held event; confirm the phone gets no second alert
   during the full provider TTL plus a bounded observation window, with no
   outbound check notification. Do not unsubscribe the browser if a binding
   might be shared; unsubscribe a last binding only after an exclusive durable
   teardown lease and stable same-subscription match. Never promise a
   previously accepted request can be recalled.

## Proposed configuration names and types (no values)

| Server-only setting | Type and authority |
| --- | --- |
| DEPOTFLOW_PHONE_PUSH_ENABLED | Strict boolean; unset, false, malformed, production or wrong deployment means off. Explicit approval is separate from this switch. |
| DEPOTFLOW_PHONE_PUSH_PREVIEW_DEPLOYMENT_ID | Exact immutable verified preview deployment identifier, not a branch/wildcard. |
| DEPOTFLOW_PHONE_PUSH_PREVIEW_ORIGIN | Exact HTTPS origin, not a URL containing a path/query, checked against the request and verified deployment. |
| DEPOTFLOW_PHONE_PUSH_AUTH_ORIGIN | Distinct isolated Supabase Auth HTTPS origin and matched isolated DB; never production. |
| DEPOTFLOW_PHONE_PUSH_PILOT_ID, DEPOTFLOW_PHONE_PUSH_OWNER_ID, DEPOTFLOW_PHONE_PUSH_DEPOT_ID | Opaque UUIDs, verified against the exact signed session and the private gate record. |
| DEPOTFLOW_PHONE_PUSH_DEVICE_BINDING | Private opaque UUID assigned only on explicit verified enrollment; never an endpoint or a browser claim of identity. |
| DEPOTFLOW_PHONE_PUSH_GATE_REVISION, DEPOTFLOW_PHONE_PUSH_EXPIRES_AT | Private durable positive integer revision and UTC expiry. Single short test window; enforce with server/database time. |
| DEPOTFLOW_PHONE_PUSH_VAPID_SUBJECT | Dedicated verified contact as a server-side mailto URI. |
| DEPOTFLOW_PHONE_PUSH_VAPID_PUBLIC_KEY | Base64url uncompressed P-256 public key; reveal only as needed for subscribe in this verified pilot. |
| DEPOTFLOW_PHONE_PUSH_VAPID_PRIVATE_KEY | Base64url P-256 private scalar, preview worker secret only; no public prefix, logs or artifact. |

Reuse the deployment-specific app/auth connection settings for the isolated
project, not production values or a global privileged application credential.
Fixed FCM origin, path policy, direct TLS, 60-second message TTL and no redirect
or retry are code-reviewed transport policy, not mutable input. Startup
defaults to off; no route, extra settings, prompt, worker registration,
provider connection or queue action when disabled or scope cannot be verified.

## Approvals and rollback

- Before any real setup: owner approves this isolated deployment target,
  exact signed browser/depot scope, resource/time limit and transport egress.
  Review the actual isolated private store, worker/script ACLs, signed auth
  and binding/revision behavior before applying preview-only schema/grants
  or generating preview-only credentials. This approval is NOT approval to
  send, activate production or schedule anything.
- Before one outbound request: owner separately approves the exact enrolled
  device, preview, generic message, short window and single test send while
  the app is closed. No working provider/physical-device evidence exists here.
- To stop: close the durable gate first, tombstone this exact enrollment,
  cancel only unsent scoped work, and preserve consumed journal state until
  the retry/inspection window closes. Disable the preview feature and
  rotate/revoke preview-only keys as appropriate. Do not run rollback
  migrations or touch production. Bounded teardown must not disturb another
  depot or browser binding. Even a fast revocation cannot recall an in-flight
  or provider-accepted push. Production rollout, stock hooks, retention and
  ongoing sending require a distinct later decision.

Primary references: [Vercel deployment protection](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication),
[Supabase Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls),
[Web Push subscription](https://web.dev/articles/push-notifications-subscribing-a-user),
[RFC 8030](https://www.rfc-editor.org/rfc/rfc8030).
