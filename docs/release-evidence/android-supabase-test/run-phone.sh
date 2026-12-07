#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ ${CODESPACES:-} == true && ${CODESPACE_NAME:-} =~ ^[a-z0-9-]+$ && ${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-} == app.github.dev ]] || { echo "Only run inside the private Codespace."; exit 1; }
command -v psql >/dev/null || { echo "psql is unavailable; do not run anything against a remote server."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is unavailable in this Codespace."; exit 1; }
if docker ps -a --format '{{.Names}}' | grep -q 'depotflow-business-browser-ci'; then echo "An existing test database must be stopped first."; exit 1; fi
repo=$PWD
git cat-file -e fac823cdf428832dd04d830efbe3da4f431c37d8^{commit} 2>/dev/null || git fetch origin sage/full-checkout-supabase-rehearsal
git cat-file -e fac823cdf428832dd04d830efbe3da4f431c37d8^{commit}
root=$(mktemp -d)
kit=$(dirname "$(realpath "$0")")
export RUNNER_TEMP="$root/run"
log="$root/progress.log"
appdir="$root/app"
mkdir -p "$appdir" "$RUNNER_TEMP"
cleanup(){ (cd "$RUNNER_TEMP/depotflow-business-e2e" && npx --yes supabase@2.119.0 stop --no-backup) >>"$log" 2>&1 || true; }
trap cleanup EXIT
git archive fac823cdf428832dd04d830efbe3da4f431c37d8 | tar -x -C "$appdir"
cp "$kit/"{seed-phone,prepare-phone-auth}.mjs "$appdir/"
cd "$appdir"
export DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY=I_VERIFY_DISPOSABLE_LOOPBACK_ONLY
echo "Preparing isolated Supabase… (test data only)"

set -euo pipefail
mkdir -p "$RUNNER_TEMP/depotflow-business-e2e/supabase"
cp supabase/tests/business-browser/config.toml "$RUNNER_TEMP/depotflow-business-e2e/supabase/config.toml"
cp -R supabase/migrations "$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations"
test "$(find "$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations" -name '*.sql' | wc -l)" -gt 100
# Production Supabase projects have this platform-owned event-trigger
# function before project migrations run. This test-only stub exists
# solely in the disposable project copy.
cat > "$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations/20260912230000_test_platform_rls_auto_enable.sql" <<'SQL'
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
as $function$
begin
  null;
end;
$function$;
SQL
# Supabase's local bootstrap grants broader default table reads than
# the hosted project baseline. Recreate the verified production
# client-read baseline in this disposable database only, immediately
# before the ACL-hardening migration under test.
cat > "$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations/20261030095900_test_platform_client_acl_baseline.sql" <<'SQL'
revoke select on table public.sale_empty_decisions, public.shop_profile from anon;
grant select on table public.sale_empty_decisions, public.shop_profile to authenticated;
SQL
(cd "$RUNNER_TEMP/depotflow-business-e2e"; set -euo pipefail
docker info >/dev/null
npx --yes supabase@2.119.0 start -x storage-api,realtime,imgproxy,edge-runtime,logflare,vector,studio,postgres-meta
npx --yes supabase@2.119.0 status -o env > "$RUNNER_TEMP/depotflow-business-status.env"
test -s "$RUNNER_TEMP/depotflow-business-status.env") >"$log" 2>&1 || { tail -16 "$log"; exit 1; }
(
set -euo pipefail
set -a
source "$RUNNER_TEMP/depotflow-business-status.env"
set +a
test "${DB_URL}" = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c "select current_setting('server_version_num')::int / 10000" | grep -q 17
migration_dir="$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations"
for f in "$migration_dir"/*.sql; do
  echo "Applying $f"
  if [[ "$f" == *20261018124000_finalize_legacy_creation_api_cutover.sql ]]; then
    # This one-way legacy API cutover is exercised only in this
    # throwaway database. First prove pre-cutover compatibility;
    # then simulate explicit operator approval in disposable CI.
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/legacy_creation_pre_cutover_compat.sql
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c "update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton"
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 \
      -c "BEGIN; SET LOCAL depotflow.legacy_creation_cutover_attempt='confirmed';" \
      -f "$f"
  else
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f "$f"
  fi
done
) >>"$log" 2>&1 || { tail -16 "$log"; exit 1; }
set -a
source "$RUNNER_TEMP/depotflow-business-status.env"
set +a
test "$DB_URL" = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
test "$API_URL" = http://127.0.0.1:54321
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY"
site="https://${CODESPACE_NAME}-3167.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
export NEXT_PUBLIC_SITE_URL="$site"
echo "Installing checkout candidates and synthetic stock…"
(npm ci --no-audit --no-fund && npm install --no-save --package-lock=false pg@8.16.3 && node seed-phone.mjs &&
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c "notify pgrst, 'reload schema'") >>"$log" 2>&1 || { tail -16 "$log"; exit 1; }
# Codespaces forwards Server Actions with a localhost Origin and the
# external X-Forwarded-Host. Allow only this disposable app's exact port.
# The checkout source, including next.config.ts, is extracted into appdir.
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const file = "next.config.ts";
const input = readFileSync(file, "utf8");
const before = 'serverActions: { bodySizeLimit: "2mb" }';
if (input.split(before).length !== 2) throw new Error("Unexpected pinned Next config");
writeFileSync(file, input.replace(before, 'serverActions: { bodySizeLimit: "2mb", allowedOrigins: ["localhost:3167"] }'));
JS
echo "Building the patched checkout app…"
env -i PATH="$PATH" HOME="$HOME" NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY" NEXT_PUBLIC_SITE_URL="$site" ./node_modules/.bin/next build >>"$log" 2>&1 || { tail -16 "$log"; exit 1; }
node prepare-phone-auth.mjs
env -i PATH="$PATH" HOME="$HOME" NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY" NEXT_PUBLIC_SITE_URL="$site" ./node_modules/.bin/next start --hostname 0.0.0.0 --port 3167 >>"$log" 2>&1 &
app_pid=$!
trap 'kill "$app_pid" 2>/dev/null || true; cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready=false
for i in {1..30}; do
  kill -0 "$app_pid" 2>/dev/null || break
  if curl --silent --fail --max-time 2 http://127.0.0.1:3167/sign-in --output "$root/sign-in.html" &&
     grep -qi '<form' "$root/sign-in.html"; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then tail -16 "$log"; exit 1; fi
printf '\nLocal sign-in page is up. Keep port 3167 Private and verify external sign-in before sharing: %s/sign-in\n' "$site"
wait "$app_pid"
