#!/usr/bin/env bash
# Sourced only by the pinned, creator-private setup launcher. No hosted DB.
set -Eeuo pipefail
prove_port() { "$launch_node" "$runner" ports "$scope" "$CODESPACE_NAME"; }
disposable_preset() {
  prove_port >/dev/null
  local source="$private_root/source"
  local supa="$private_root/stack/supabase"
  mkdir -p "$private_root/home" "$source" "$supa"
  git archive "$approved_sha" package.json package-lock.json supabase/migrations supabase/tests/business-browser/config.toml supabase/tests/legacy_creation_pre_cutover_compat.sql |
    tar -x -C "$source"
  cp "$source/supabase/tests/business-browser/config.toml" "$supa/config.toml"
  sed -i 's/^project_id = "depotflow-business-browser-ci"$/project_id = "depotflow-private-android-setup"/' "$supa/config.toml"
  grep -qx 'project_id = "depotflow-private-android-setup"' "$supa/config.toml"
  cp -R "$source/supabase/migrations" "$supa/migrations"
  [[ ! -e "$supa/.temp" && ! -e "$source/.env" ]]
  [[ $(find "$supa/migrations" -name '*.sql' | wc -l) -gt 100 ]]
  # The two local-only bootstrap shims match signed CI; they are never installed in hosted Supabase.
  cat > "$supa/migrations/20260912230000_test_platform_rls_auto_enable.sql" <<'SQL'
create or replace function public.rls_auto_enable()
returns event_trigger language plpgsql as $function$ begin null; end; $function$;
SQL
  cat > "$supa/migrations/20261030095900_test_platform_client_acl_baseline.sql" <<'SQL'
revoke select on table public.sale_empty_decisions, public.shop_profile from anon;
grant select on table public.sale_empty_decisions, public.shop_profile to authenticated;
SQL
}
scrubbed() {
  local seconds
  seconds=$(( $(jq -er .pin.until "$scope") / 1000 - $(date +%s) ))
  ((seconds>0)) || return 1
  timeout -s TERM -k 10s "$seconds" env -i PATH="$PATH" HOME="$private_root/home" CI=1 "$@"
}
stack_cli() {
  ( cd "$private_root/stack" && scrubbed npx --yes supabase@2.119.0 "$@" --network-id "$network_name" )
}
psql_local() {
  scrubbed psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -X -At -v ON_ERROR_STOP=1 "$@"
}
start_disposable_db() {
  # Pre-create only a labelled disposable Docker bridge. No global daemon changes.
  command -v docker >/dev/null
  scrubbed docker info >/dev/null
  if ss -ltnH | awk '{print $4}' | grep -Eq ':(3167|5432[0-9])$'; then return 1; fi
  if scrubbed docker network inspect "$network_name" >/dev/null 2>&1; then return 1; fi
  local previous_containers previous_volumes
  previous_containers=$(scrubbed docker ps -a --format '{{.Names}}')
  previous_volumes=$(scrubbed docker volume ls --format '{{.Name}}')
  if grep -qE '^supabase_.*_depotflow-private-android-setup$' <<<"$previous_containers"$'\n'"$previous_volumes"; then
    return 1
  fi
  prove_port >/dev/null
  launch_phase=local_bridge_create
  scrubbed docker network create --driver bridge --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1     --label org.depotflow.scope=private-android-setup "$network_name" >/dev/null
  network_created=true
  stack_started=true
  launch_phase=local_stack_start
  stack_cli start -x storage-api,realtime,imgproxy,edge-runtime,logflare,vector,studio,postgres-meta,mailpit     >"$private_root/services.log" 2>&1
  launch_phase=local_bindings
  prove_port >/dev/null
  # Never proceed with a non-loopback local service binding.
  local container bind count=0 containers
  containers=$(scrubbed docker ps --filter "network=$network_name" --format '{{.Names}}')
  while read -r container; do
    [[ "$container" =~ ^supabase_[a-z0-9_-]+_depotflow-private-android-setup$ ]] || return 1
    bind=$(scrubbed docker port "$container")
    [[ -z "$bind" ]] || ! grep -qvE ' -> 127[.]0[.]0[.]1:[0-9]+$' <<<"$bind" || return 1
    count=$((count+1))
  done <<<"$containers"
  ((count>=2))
  scrubbed docker port supabase_db_depotflow-private-android-setup | grep -q ' -> 127.0.0.1:54322$'
  scrubbed docker port supabase_kong_depotflow-private-android-setup | grep -q ' -> 127.0.0.1:54321$'
  test "$(psql_local -c "select current_setting('server_version_num')::int/10000")" = 17
  launch_phase=local_migrations
  for f in "$private_root/stack/supabase/migrations/"*.sql; do
    if [[ "$f" == *20261018124000_finalize_legacy_creation_api_cutover.sql ]]; then
      psql_local -f "$private_root/source/supabase/tests/legacy_creation_pre_cutover_compat.sql"
      psql_local -c "update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton"
      psql_local -c "BEGIN; SET LOCAL depotflow.legacy_creation_cutover_attempt='confirmed';" -f "$f"
    else
      psql_local -f "$f"
    fi
  done >"$private_root/migrations.log" 2>&1
  psql_local -c "notify pgrst, 'reload schema'" >/dev/null
}
