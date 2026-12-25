# Isolated hosted Sentry synthetic proof (prospective one-shot test ref)

This is **not a production workflow proposal**. This local candidate is based on
the pinned reviewed DepotFlow server SDK donor tree. The temporary branch
`cipher/depotflow-sentry-hosted-once-dec25` would reuse the **existing**
default-registered `.github/workflows/verify-app.yml` file only on this
test ref (never merge this branch's workflow over main). It adds preview-off
for exactly its own branch, retains the held SDK branch's preview fence and
does not modify any production environment or customer operation.

GitHub documentation:
- [Manual workflow dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch):
  an existing default-registered workflow can receive a selected ref.
- [Environment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments):
  public repos can have selected-branch protection and required reviewers.
- [Environment without deployment](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idenvironment):
  `deployment: false` avoids a deployment object; custom protection rules
  cannot be combined with it. Use only built-in branch/reviewer controls.
- [Secrets](https://docs.github.com/en/actions/reference/security/secrets):
  environment secrets are read when the protected job starts.
- [Billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions):
  standard GitHub-hosted runners on public repos are free. No larger runner,
  cache or artifact upload is configured here.

## External approval setup, not done

1. Verify public repo, exact candidate ref and preview-off before **any**
   branch publication. Publish only the explicitly approved test ref (no PR,
   no merge, no scheduler). Record the exact resulting branch commit SHA.
2. Separately authorize/configure a dedicated environment
   `depotflow-sentry-hosted-once-dec25`, restricted to the exact test branch
   with a built-in required reviewer, no bypass and no production secrets.
   Ensure none of the four unique names below is already inherited at a wider
   scope. Environment secrets must be **environment-only**, never repository,
   environment variables, dispatch inputs, committed text, logs or outputs.
   If GitHub does not support the specified protection in this environment,
   hold. Do not fall back to an unprotected job.
3. After exactly one separately approved manual dispatch, identify the exact
   new immutable run ID and commit from trusted GitHub metadata; verify this
   is the pending protected job, attempt 1, correct workflow/ref/repository.
   The preflight job has no secrets. Configure the following four temporary
   environment secrets while the protected job is waiting:
   - `DF_SENTRY_TEST_RUN_ID_DEC25`: exact approved run ID.
   - `DF_SENTRY_TEST_SHA_DEC25`: exact approved test-ref commit SHA.
   - `DF_SENTRY_TEST_PROJECT_ID_DEC25`: independently verified numeric ID
     of the approved **depotflow-server** project (not JobSift).
   - `DF_SENTRY_TEST_DSN_DEC25`: matching unique active DSN as a plain value,
     obtained from the authorized project and passed through secure stdin.
   The external SHA is a pin on the already-existing commit, not a
   self-referential value embedded in the commit. The approved run ID makes
   a second dispatch ineligible; the attempt check refuses reruns.
4. Only approve the verified pending protected job. Its first step checks
   repository, branch, workflow, commit, run attempt, exact checkout HEAD and
   protected run/commit/project authorization **without** DSN. The following
   build step has no DSN or database credentials. Locked public packages
   install with lifecycle scripts disabled; the actual Next build is a
   disposable local fixture with a generated non-customer error route,
   synthetic publishable Supabase data, and no-egress guard.
5. Only the final gated step receives the DSN; the driver checks authority
   again and pipes it to a child whose environment is a fixed allowlist. It
   runs an isolated loopback app, one route request and one guarded HTTPS
   POST to the exact approved Sentry project. The shared local POST marker
   prevents SDK retry. Raw SDK/Next output is discarded, only safe aggregate
   result and static DNS/TLS/connect error codes are reported. 2xx means
   accepted by ingest, not confirmed project visibility. Independently
   inspect the exact project's test event; never retry on uncertainty.
6. After the exact terminal outcome, separately authorize cleanup of these
   test-only secrets/environment and branch; do not change production
   settings, keys, other jobs or the customer's data. If the dispatch or
   environment approval is uncertain, inspect existing run metadata rather
   than repeating it.

Node preloader denies unexpected socket/DNS traffic for the reviewed SDK and
fixture. It is not a kernel firewall for hostile native code; the actual
step uses the pinned known application, SDK and isolated synthetic input.
No proxy overrides, custom CA, TLS bypass, real accounts, database, deployment,
frontend changes or background scheduling are required.

## Offline verification

`node --test validation/sentry_hosted_synthetic/*.test.cjs validation/sentry_hosted_synthetic/*.test.mjs`

These tests simulate authorization, run/commit mismatches, consumed
fixtures, secret-read ordering, egress and a known mock TLS error. They
do not prove GitHub environment configuration, real DNS/Sentry ingestion
or hosted execution. No live test or configuration is implied.
