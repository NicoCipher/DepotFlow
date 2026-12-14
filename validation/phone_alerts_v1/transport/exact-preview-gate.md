# Pin one immutable preview without opening it on redeploy

The module beside this document is an offline allow/deny contract, not a
network client, a Vercel integration, a browser script endpoint or an auth
verifier. It is unimported by the app. Keep the signed development-only
controls in #428, the transport in #429, and the one-device plan in #430.

## Runtime contract

Read only Vercel's [system environment](https://vercel.com/docs/environment-variables/system-environment-variables)
for VERCEL, VERCEL_ENV, VERCEL_PROJECT_ID, VERCEL_DEPLOYMENT_ID and VERCEL_URL.
The project and deployment IDs are available at runtime when system values
are exposed. Require the canonical deployment origin, not a branch/custom or
moving alias. Do not trust Host, forwarded headers, query parameters or
client-supplied claims as the source of identity. Protect the deployment
using the isolated project's Vercel authentication as well.

The preview's internal gate lookup requires a verified [Vercel function OIDC
identity](https://vercel.com/docs/oidc/reference), including signature against
pinned trusted issuer keys and verified subject/team, audience, times,
environment and exact immutable project/deployment claims. Its separate
worker DB identity must come from the verified private workload-to-DB
mapping, not Supabase user metadata, an inbound request header, or a
generic service-role pass-through. This candidate compares already-verified
records and does not fetch keys, decode tokens or prove their issuer
signatures. The runtime adapter must fail closed if its verifier or
independent gate store is absent/unavailable.

Resolve the isolated preview Auth host/issuer and database identity on the
server and reject production project IDs before reading any owner session.
Keep a separate control-plane pin and verified production project exclusion;
never derive the allow pin from the deployment's own runtime env. For the
browser, require the already-verified scoped owner, active exact depot and
server-bound one-device intent. The intent may precede actual browser
subscription; it is not proof of an enrolled endpoint. Reuse the existing
depot Home Server Action POST. Validate canonical request host/origin plus
same-origin POST before auth writes, then enforce CSRF and recheck consent under
the DB lock. Only serve the existing versioned worker code to a signed
eligible same-origin service-worker request, never via a public static file.
Wrong/unsigned requests must be indistinguishable from off. Private/no-store
unshared responses, JavaScript content type and strict narrow worker scope
(or a defined failure when Android does not send required metadata) must be
verified on the exact protected preview before requesting notification
permission. No new UX or duplicate worker is proposed.

For private delivery, do not expose an HTTP claim endpoint. Pass the returned
fence (including current gate revision, expiry, owner/depot/device and exact
deployment) to the same private durable claim transaction as in #427–430.
Recheck both scopes together before consuming once. The one-device bound
consent and operator kill switch still apply. Missing, ambiguous, stale or
unattested results cannot authorize enrollment or transport.

## No pin-before-ID chicken-and-egg

1. After a separate setup approval, create a deployment **inert** on a
   dedicated preview-only Vercel project with its own synthetic Auth/DB.
   Enable system identity exposure before building if required. Provision
   no live sender secret and create no open pilot gate. Merely enabling these
   identity variables leaves the feature off.
2. Separately verify the resulting deployment’s immutable ID, project ID and
   canonical per-deployment HTTPS origin in the trusted Vercel management
   plane; verify exact code SHA and isolated Auth/DB project/exclusion list.
   Record the allow pin in a **separate operator-controlled, access-restricted
   preview gate record**. The deployment reads this only at runtime with a
   verified workload identity. Closing the gate takes effect without redeploy.
   Any other deployment, even from the same branch, gets no matching row.
3. Do not put the newly learned deployment ID into a new project environment
   variable and rebuild: that rebuild has a new ID and remains ineligible.
   If an independent runtime pin cannot be made securely available, stop
   with the feature off. No branch-name/alias exception or broad enable
   override. Updating code, identity settings, origin, Auth, or deployment
   requires a fresh exact pin and approval, never promotion of the old pin.
4. After actual eligible preview verification and a separately approved
   physical Android send, follow #430 for one message and post-opt-out
   zero-request proof. No provider access is necessary to verify this gate
   draft. No preview or project settings have been inspected or changed here.
