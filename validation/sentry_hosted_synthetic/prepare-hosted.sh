#!/usr/bin/env bash
set -euo pipefail
# No secrets are injected into this workflow step. Fail if accidentally added.
[[ -z "${DF_TEST_DSN:-}" && -z "${DEPOTFLOW_SENTRY_DSN:-}" ]]
node validation/sentry_hosted_synthetic/authority-check.mjs preflight
fixture="$RUNNER_TEMP/depotflow-sentry-hosted"
mkdir -m 700 "$fixture"
git archive "$GITHUB_SHA" | tar -x -C "$fixture"
mkdir -p "$fixture/src/app/api/monitoring-test-fixture" "$fixture/fixture-home" "$fixture/fixture-proof"
cat > "$fixture/src/app/api/monitoring-test-fixture/route.ts" <<'ROUTE'
export const dynamic = "force-dynamic";
export async function GET() {
  throw new Error("DEPOTFLOW_SYNTHETIC_SERVER_ERROR");
}
ROUTE
for file in egress-policy.cjs event-egress.cjs diagnostics.cjs approved-ca.cjs send-one.mjs; do
  cp "validation/sentry_hosted_synthetic/$file" "$fixture/fixture-proof/$file"
done
cp validation/sentry_hosted_synthetic/build-netguard.cjs "$fixture/build-netguard.cjs"
(
  cd "$fixture"
  env -i PATH="$PATH" HOME="$fixture/fixture-home" npm_config_registry=https://registry.npmjs.org/ \
    npm_config_cache="$fixture/fixture-home/npm-cache" npm ci --ignore-scripts --no-audit --no-fund \
    > "$fixture/fixture-proof/install.log" 2>&1
  env -i PATH="$PATH" HOME="$fixture/fixture-home" NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43127 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic_fixture_only \
    NODE_OPTIONS="--require=$fixture/build-netguard.cjs" DF_NETWORK_PROOF="$fixture/fixture-proof/build-network.log" \
    ./node_modules/.bin/next build > "$fixture/fixture-proof/build.log" 2>&1
  test ! -e "$fixture/fixture-proof/build-network.log"
  test -f .next/BUILD_ID
  node -e 'const fs=require("node:fs");fs.writeFileSync("fixture-proof/build-authority.json",JSON.stringify({sha:process.argv[1],run:process.argv[2]}),{flag:"wx",mode:0o600})' "$GITHUB_SHA" "$GITHUB_RUN_ID"
)
printf 'Disposable synthetic build verified.\n'
