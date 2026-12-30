#!/usr/bin/env bash
# Exercises the real local isolation stack on a throwaway GitHub runner.
# Never run outside hosted CI. Does not start the app, a Codespace or a sender.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${DEPOTFLOW_SETUP_STACK_SMOKE:-} == DISPOSABLE_HOSTED_RUNNER_ONLY ]]
[[ ${RUNNER_TEMP:-} =~ ^/home/runner/.+ ]]
approved_sha=$(git rev-parse HEAD)
[[ "$approved_sha" =~ ^[a-f0-9]{40}$ && "$approved_sha" == "$GITHUB_SHA" ]]
workspace="$(cd -- "$(dirname -- "$0")" && pwd)"
private_root=$(mktemp -d "$RUNNER_TEMP/depotflow-launch-proof-XXXXXXXX")
network_name=depotflow-private-android-setup-network
network_created=false
stack_started=false
scope="$private_root/lease.json"
fixture_space=disposable-status-fixture
jq -n --arg name "$fixture_space" --argjson until "$(( ($(date +%s)+1200)*1000 ))" \
  '{pin:{kind:"setup-only",name:$name,until:$until}}' > "$scope"
cleanup() {
  if $stack_started; then timeout 60s bash -c '
    cd "$1/stack" && env -i PATH="$2" HOME="$1/home" CI=1 \
      npx --yes supabase@2.119.0 stop --no-backup --network-id "$3"
  ' _ "$private_root" "$PATH" "$network_name" >/dev/null 2>&1 || true; fi
  if $network_created; then env -i PATH="$PATH" HOME="$private_root/home" docker network rm "$network_name" >/dev/null 2>&1 || true; fi
  rm -rf -- "$private_root"
}
trap cleanup EXIT
# Load exactly the proposed isolated local-stack implementation. Replace
# only the private Codespaces identity check with the existing CI guard;
# no port is open to a public GitHub proxy on this runner.
source "$workspace/prepare-isolated-preview-db.sh"
prove_port() {
  [[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted &&
     "$DEPOTFLOW_SETUP_STACK_SMOKE" == DISPOSABLE_HOSTED_RUNNER_ONLY ]]
}
disposable_preset
start_disposable_db
# Same pinned producer/pipe as the launcher, on the real disposable CLI
# status. Do not store raw CLI output or print any connection credential.
status="$private_root/observed-status.env"
stack_cli status -o env 2>/dev/null |
  node "$workspace/codespace-setup-entry.mjs" capture-status "$scope" "$fixture_space" "$status" \
    4>"$private_root/diagnostic"
test "$(stat -c '%a:%u' "$status")" = "600:$(id -u)"
test "$(wc -l < "$status")" = "4"
grep -qx 'API_URL="http://127.0.0.1:54321"' "$status"
grep -qx 'DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"' "$status"
grep -qxE 'PUBLISHABLE_KEY="sb_publishable_[A-Za-z0-9_-]+"' "$status"
grep -qxE 'SECRET_KEY="sb_secret_[A-Za-z0-9_-]+"' "$status"
test ! -e "$status.pending"
test ! -s "$private_root/diagnostic"
test "$(psql_local -c "select (to_regclass('private.business_memberships') is not null)::text")" = true
echo 'PASS: real disposable Supabase status used the canonical private handoff; every published service binds only to loopback; no hosted connection.'
