#!/usr/bin/env bash
# Start the original-checkout Android preview on synthetic data only.
# Run on the existing private Codespace with editor auto-forward disabled.
set -Eeuo pipefail
umask 077
[[ ${CODESPACES:-} == true && ${CODESPACE_NAME:-} =~ ^[a-z0-9-]+$ && ${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-} == app.github.dev ]]
[[ ${DEPOTFLOW_APPROVED_PRIVATE_CODESPACE:-} == "$CODESPACE_NAME" ]]
for x in gh psql docker npx ss timeout npm node curl flock; do command -v "$x" >/dev/null; done
case "$(git remote get-url origin)" in
  https://github.com/NicoCipher/DepotFlow|https://github.com/NicoCipher/DepotFlow.git|git@github.com:NicoCipher/DepotFlow.git) ;;
  *) echo 'Use the verified DepotFlow Codespace repository.' >&2; exit 1;;
esac
git cat-file -e 'bc80ddb31a0eea593915caae412699645538c9d0^{commit}'
docker info >/dev/null
if ss -ltnH | awk '{print $4}' | grep -Eq ':(54320|54321|54322|54323|54324|54325|54326|54327|54328|54329)$'; then
  echo 'A local database stack already owns the test ports. Stop before installing anything.' >&2
  exit 1
fi
# Turn off editor automatic port forwarding in this private Codespace before running.
# Read GitHub's current state, not just the local listener list. Private forwards
# are still forwards. An unavailable port check is a hard stop.
require_unforwarded_db_ports() {
  local phase="$1" port_listing
  port_listing="$(gh codespace ports --codespace "$CODESPACE_NAME")" || {
    echo "Cannot verify Codespace port visibility ($phase)." >&2
    exit 1
  }
  if grep -Eq '(^|[[:space:]])5432[0-9]([[:space:]]|$)' <<<"$port_listing"; then
    echo "Database ports are forwarded in this Codespace ($phase). Stopping the rehearsal." >&2
    exit 1
  fi
}
require_unforwarded_db_ports 'before starting'
require_private_app() {
  local listing
  listing="$(gh codespace ports --codespace "$CODESPACE_NAME")"
  grep -Eq '(^|[[:space:]])3167[[:space:]]+private([[:space:]]|$)' <<<"$listing"
}
require_private_app || { echo 'Only a private app port may be used.' >&2; exit 1; }
exec 9>/tmp/depotflow-android-rehearsal.lock
flock -n 9
if ss -ltnH | awk '{print $4}' | grep -Eq ':3167$'; then exit 1; fi
root="$(mktemp -d /tmp/depotflow-phone-XXXXXXXX)"
export RUNNER_TEMP="$root/run"
app="$root/app"
mkdir -p "$RUNNER_TEMP" "$app"
started=false
app_pid=''
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  rm -f -- "$root/login.json"
  if [[ "$started" == true ]]; then
    (cd "$RUNNER_TEMP/depotflow-business-e2e" && timeout 90s npx --yes supabase@2.119.0 stop --no-backup) || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git archive 'bc80ddb31a0eea593915caae412699645538c9d0' | tar -x -C "$app"
cd "$app"
export NEXT_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
# Keep the app's lockfile install intact. The two fixture scripts alone need pg.
mkdir -p "$root/fixture-deps"
npm install --prefix "$root/fixture-deps" --no-package-lock --no-audit --no-fund pg@8.16.3
if [[ ! -e node_modules/pg ]]; then ln -s "$root/fixture-deps/node_modules/pg" node_modules/pg; fi
node -e 'if (require("pg/package.json").version !== "8.16.3") process.exit(1)'
mkdir -p "$RUNNER_TEMP/depotflow-business-e2e/supabase"
cp supabase/tests/business-browser/config.toml "$RUNNER_TEMP/depotflow-business-e2e/supabase/config.toml"
sed -i 's/^project_id = "depotflow-business-browser-ci"$/project_id = "depotflow-paused-release-check"/' "$RUNNER_TEMP/depotflow-business-e2e/supabase/config.toml"
grep -qx 'project_id = "depotflow-paused-release-check"' "$RUNNER_TEMP/depotflow-business-e2e/supabase/config.toml"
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

# Supabase starts only under the newly created local project ID.
started=true
( cd "$RUNNER_TEMP/depotflow-business-e2e" && timeout 6m npx --yes supabase@2.119.0 start -x storage-api,realtime,imgproxy,edge-runtime,logflare,vector,studio,postgres-meta ) > "$root/services.log" 2>&1 || { echo 'Disposable stack failed to start.' >&2; exit 1; }
require_unforwarded_db_ports 'after services start and before baseline SQL'
# Use a fixed loopback URL; never read a project connection string from the repository.
export DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
db(){ psql "$DB_URL" -X -v ON_ERROR_STOP=1 "$@"; }
test "$(db -Atc "select current_setting('server_version_num')::int / 10000")" = 17
migration_dir="$RUNNER_TEMP/depotflow-business-e2e/supabase/migrations"
for f in "$migration_dir"/*.sql; do
  echo "Applying $f"
  if [[ "$f" == *20261018124000_finalize_legacy_creation_api_cutover.sql ]]; then
    # This one-way legacy API cutover is exercised only in this
    # throwaway database. First prove pre-cutover compatibility;
    # then simulate explicit operator approval in disposable CI.
    db -f supabase/tests/legacy_creation_pre_cutover_compat.sql
    db -c "update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton"
    db \
      -c "BEGIN; SET LOCAL depotflow.legacy_creation_cutover_attempt='confirmed';" \
      -f "$f"
  else
    db -f "$f"
  fi
done

# These unchanged CI fixtures are allowed only inside this pinned temporary
# archive, after the same isolated baseline is rebuilt and rechecked.
require_unforwarded_db_ports 'before synthetic fixtures'
require_private_app
for service in db kong; do
  docker inspect -f '{{.State.Running}}' "supabase_${service}_depotflow-paused-release-check" | grep -qx true
done
export DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY=I_VERIFY_DISPOSABLE_LOOPBACK_ONLY
export DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE=I_VERIFY_SYNTHETIC_WRITES_ONLY
export DEPOTFLOW_COMPLETE_RETURN_E2E=I_VERIFY_SYNTHETIC_COMBINED_ONLY
export DEPOTFLOW_PRIVATE_PHONE_REHEARSAL=I_VERIFY_PRIVATE_SYNTHETIC_PHONE_ONLY
export ONLY_SYNTHETIC_DEPOT_ID=a7300000-0000-4000-9000-000000000001
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
export NEXT_PUBLIC_SITE_URL="https://${CODESPACE_NAME}-3167.app.github.dev"
# Never source emitted credentials or print them. Read only expected keys.
status="$(cd "$RUNNER_TEMP/depotflow-business-e2e" && npx --yes supabase@2.119.0 status -o env 2>/dev/null)"
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(sed -n 's/^PUBLISHABLE_KEY="\(sb_publishable_[a-zA-Z0-9_-]*\)"$/\1/p' <<<"$status")"
export SECRET_KEY="$(sed -n 's/^SECRET_KEY="\(sb_secret_[a-zA-Z0-9_-]*\)"$/\1/p' <<<"$status")"
unset status
[[ "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" =~ ^sb_publishable_[a-zA-Z0-9_-]+$ && "$SECRET_KEY" =~ ^sb_secret_[a-zA-Z0-9_-]+$ ]]

# Refuse drift. Strip only the runner-identity clause, not the hardcoded
# loopback/fixture protections, from copies in the disposable archive.
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import fs from "node:fs";
for (const file of ["seed-full-checkout-ci","rehearse-combined-return-checkout"]) {
  const source=fs.readFileSync("scripts/"+file+".mjs","utf8");
  const marker='process.env.GITHUB_ACTIONS!=="true" || ';
  assert.equal(source.split(marker).length,2);
  fs.writeFileSync("scripts/"+file+"-phone.local.mjs",source.replace(marker,""),{flag:"wx",mode:0o600});
}
const f="next.config.ts";
const source=fs.readFileSync(f,"utf8");
const marker='bodySizeLimit: "2mb"';
assert.equal(source.split(marker).length,2);
const origins=JSON.stringify(["localhost:3167", "127.0.0.1:3167",new URL(process.env.NEXT_PUBLIC_SITE_URL).host]);
fs.writeFileSync(f,source.replace(marker,marker+", allowedOrigins: "+origins));
JS
node scripts/seed-full-checkout-ci-phone.local.mjs
node scripts/rehearse-combined-return-checkout-phone.local.mjs --prepare-browser
require_unforwarded_db_ports 'after preparing synthetic fixtures'
require_private_app
db -c "notify pgrst, 'reload schema'"
export DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS="$(node -p 'Date.now()+30*60*1000')"
node scripts/prepare-disposable-phone-owner.mjs "$root/login.json"
unset SECRET_KEY
node node_modules/next/dist/bin/next dev --hostname 0.0.0.0 --port 3167 >"$root/app.log" 2>&1 &
app_pid=$!
for _ in {1..45}; do
  if curl -fsS --max-time 3 http://127.0.0.1:3167/sign-in -o /dev/null; then break; fi
  kill -0 "$app_pid"
  sleep 2
done
curl -fsS --max-time 3 http://127.0.0.1:3167/sign-in -o /dev/null
require_unforwarded_db_ports 'before enabling the synthetic depot'
require_private_app
test "$(db -Atc "with p as (update private.full_checkout_pilot set enabled=true where singleton and not enabled and business_id='$ONLY_SYNTHETIC_DEPOT_ID' returning 1) select count(*) from p")" = 1
echo "PHONE_PREVIEW_READY $NEXT_PUBLIC_SITE_URL"
echo "Private test folder: $root"
# Keep monitoring while the timed test is available; EXIT tears it down.
while (( $(date +%s)*1000 < DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS )); do
  kill -0 "$app_pid"
  sleep 10
  require_unforwarded_db_ports 'while the test is live'
  require_private_app
done
