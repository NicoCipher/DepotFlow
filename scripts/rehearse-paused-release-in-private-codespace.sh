#!/usr/bin/env bash
# Run only inside the current owner's isolated Codespace. No app port
# forwarding, no linked Supabase, no production IDs or test sale.
set -Eeuo pipefail
umask 077
[[ ${CODESPACES:-} == true && ${CODESPACE_NAME:-} =~ ^[a-z0-9-]+$ && ${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-} == app.github.dev ]]
[[ ${DEPOTFLOW_APPROVED_PRIVATE_CODESPACE:-} == "$CODESPACE_NAME" ]]
for x in gh psql docker npx sha256sum ss timeout; do command -v "$x" >/dev/null; done
case "$(git remote get-url origin)" in
  https://github.com/NicoCipher/DepotFlow|https://github.com/NicoCipher/DepotFlow.git|git@github.com:NicoCipher/DepotFlow.git) ;;
  *) echo 'Use the verified DepotFlow Codespace repository.' >&2; exit 1;;
esac
git cat-file -e 'c64db5726cf5f2c2a55a4744a7dc3a2b755924b0^{commit}'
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
root="$(mktemp -d)"
export RUNNER_TEMP="$root/run"
app="$root/app"
mkdir -p "$RUNNER_TEMP" "$app" "$root/package"
started=false
cleanup() {
  if [[ "$started" == true ]]; then
    (cd "$RUNNER_TEMP/depotflow-business-e2e" && timeout 90s npx --yes supabase@2.119.0 stop --no-backup) || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git archive 'c64db5726cf5f2c2a55a4744a7dc3a2b755924b0' | tar -x -C "$app"
gh run download 47785337217 --repo NicoCipher/DepotFlow --name paused-checkout-candidate --dir "$root/package"
( cd "$root/package" && printf '%s  %s\n' '7459e8639c019456a29018f22fdf7bc70988082404905d4de6cd655250f248ae' 'paused-checkout-candidate.sql' | sha256sum --check --strict )
cd "$app"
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
( cd "$RUNNER_TEMP/depotflow-business-e2e" && timeout 10m npx --yes supabase@2.119.0 start -x storage-api,realtime,imgproxy,edge-runtime,logflare,vector,studio,postgres-meta )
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

for f in candidate-confirm-saved-opening-crates.sql candidate-invited-depot-setup.sql candidate-owner-starting-stock.sql candidate-post-on-hand-opening-stock.sql candidate-owner-empty-return-handoff.sql; do
  db -f "docs/release-evidence/$f"
done
test "$(db -Atc "select to_regclass('private.full_checkout_pilot') is null")" = t
# The package itself aborts on a changed database, unsafe grants or active checkout.
require_unforwarded_db_ports 'before exact migration'
db -f "$root/package/paused-checkout-candidate.sql"
db -f docs/release-evidence/verify-paused-complete-checkout-install.sql
require_unforwarded_db_ports 'before recording a pass'
echo 'PASS: exact package installed on the private isolated Codespace database with all sales off.'
echo "Rehearsal work folder: $root"
