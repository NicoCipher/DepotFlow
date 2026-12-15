#!/usr/bin/env bash
# Test-only. Exact approved creator-private Codespace with reviewed operator
# scope receipt. Requires a pre-existing private app forward; never opens one.
set -Eeuo pipefail
umask 077
# Stage labels are fixed and never contain command output, identifiers or paths.
# A failed command may print credentials in its diagnostics: only the fixed
# failure line reaches caller stderr, even before a private folder exists.
exec 3>&2 2>/dev/null
launch_phase=scope_preflight
private_root=
network_name=depotflow-private-android-setup-network
network_created=false
stack_started=false
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" || true; fi
  if $stack_started; then timeout 60s bash -c '
    cd "$1/stack" && env -i PATH="$2" HOME="$1/home" CI=1 \
      npx --yes supabase@2.119.0 stop --no-backup --network-id "$3"
  ' _ "$private_root" "$PATH" "$network_name" >/dev/null 2>&1 || true; fi
  if $network_created; then env -i PATH="$PATH" HOME="$private_root/home" docker network rm "$network_name" >/dev/null 2>&1 || true; fi
  [[ "$private_root" =~ ^/tmp/depotflow-android-private-[[:alnum:]]{8}$ ]] && rm -rf -- "$private_root"
}
trap 'exit 130' INT
trap 'exit 143' TERM
report_listener_failure() {
  local file="$private_root/listener.failure" bytes pair
  [[ -f "$file" && ! -L "$file" ]] || return 0
  bytes=$(stat -c %s "$file") || return 0
  [[ "$bytes" =~ ^[0-9]{1,3}$ ]] && ((bytes <= 96)) || return 0
  IFS= read -r pair <"$file" || return 0
  # Exact length rejects extra lines, trailing bytes and nul filtering.
  ((bytes == ${#pair}+1)) || return 0
  case "$pair" in
    "entry unclassified"|"scope receipt_invalid"|"dependencies sdk_import_failed"|\
    "origin private_port_unverified"|"origin lease_too_short"|\
    "local_status record_open_failed"|"local_status record_type_invalid"|"local_status record_access_invalid"|\
    "local_status record_size_invalid"|"local_status record_read_failed"|"local_status record_publish_failed"|\
    "local_status api_origin_invalid"|"local_status db_origin_invalid"|"local_status key_shape_invalid"|\
    "fixtures local_client_unavailable"|"fixtures gate_read_failed"|"fixtures signup_enable_failed"|\
    "fixtures synthetic_owner_rejected"|"fixtures signup_restore_failed"|"fixtures synthetic_depot_rejected"|"fixtures selection_restore_failed"|\
    "listener lease_unverified"|"listener start_failed"|"listener login_write_failed"|"listener close_failed"|"listener stop_failed")
      printf 'DEPOTFLOW_SETUP_NODE_FAILED phase=%s reason=%s\n' "${pair%% *}" "${pair#* }" >&3 || true ;;
  esac
}
finish_launch() {
  local status=$?
  if ((status != 0)); then
    printf 'DEPOTFLOW_SETUP_FAILED phase=%s\n' "$launch_phase" >&3 || true
    if [[ "$launch_phase" == private_listener || "$launch_phase" == local_status ]]; then report_listener_failure || true; fi
  fi
  if [[ -n "$private_root" ]]; then cleanup || true; fi
  exit "$status"
}
trap finish_launch EXIT
[[ $# == 1 && $1 == /* ]]
scope=$1
[[ ${CODESPACES:-} == true && ${CODESPACE_NAME:-} =~ ^[a-z0-9-]+$ ]]
[[ ${GITHUB_REPOSITORY:-} == NicoCipher/DepotFlow ]]
for tool in git node npm npx gh docker psql ss flock timeout jq stat; do command -v "$tool" >/dev/null; done
case "$(git remote get-url origin)" in
  https://github.com/NicoCipher/DepotFlow|https://github.com/NicoCipher/DepotFlow.git|git@github.com:NicoCipher/DepotFlow.git) ;;
  *) exit 1 ;;
esac
[[ "$(gh api user --jq .login)" == NicoCipher ]]
launch_node=$(command -v node)
bundle="$(cd -- "$(dirname -- "$0")" && pwd)"
runner="$bundle/codespace-setup-entry.mjs"
[[ ! -L "$scope" && -f "$scope" && "$(stat -c %a "$scope")" == 600 && "$(stat -c %u "$scope")" == "$(id -u)" ]]
approved_sha=$(jq -er '.pin.sha' "$scope")
[[ "$approved_sha" =~ ^[a-f0-9]{40}$ ]]
git cat-file -e "$approved_sha^{commit}"
[[ "$(git rev-parse HEAD)" == "$approved_sha" ]]
# Refuse dirty or uncommitted launcher content. Runtime modules must be the
# exact checked-in copies that passed review, not editable incoming files.
git diff --quiet "$approved_sha" -- "$bundle"
bundle_rel=$(realpath --relative-to="$(git rev-parse --show-toplevel)" "$bundle")
[[ "$bundle_rel" == validation/phone_alerts_v1/transport/private-launch ]]
for f in launch-codespace-setup.sh prepare-isolated-preview-db.sh codespace-setup-entry.mjs; do
  git cat-file -e "$approved_sha:$bundle_rel/$f"
done
for f in codespace-preflight.mjs private-app-origin.mjs timed-private-listener.mjs rehearsal-http.mjs \
  rehearsal-supabase.mjs signed-setup-preview.mjs setup-route-policy.mjs; do
  git cat-file -e "$approved_sha:$bundle_rel/$f"
done
[[ "$("$launch_node" "$runner" verify "$scope" "$CODESPACE_NAME")" == "$approved_sha" ]]
launch_phase=local_lease
exec 9>/tmp/depotflow-private-android-setup.lock
flock -n 9
launch_phase=private_workspace
private_root=$(mktemp -d /tmp/depotflow-android-private-XXXXXXXX)
# shellcheck source=prepare-isolated-preview-db.sh
source "$bundle/prepare-isolated-preview-db.sh"
launch_phase=source_snapshot
disposable_preset
launch_phase=dependency_install
( cd "$private_root/source" && scrubbed npm ci --ignore-scripts --no-audit --no-fund ) \
  >"$private_root/dependencies.log" 2>&1
launch_phase=local_stack_preflight
start_disposable_db
launch_phase=local_status
stack_cli status -o env 2>/dev/null |
  "$launch_node" "$runner" capture-status "$scope" "$CODESPACE_NAME" "$private_root/local-status.env" \
    3>&- 4>"$private_root/listener.failure"
rm -f -- "$private_root/listener.failure"
launch_phase=private_entry_staging
proof="$private_root/source/setup"
mkdir -p "$proof"
for f in codespace-setup-entry.mjs codespace-preflight.mjs timed-private-listener.mjs \
  private-app-origin.mjs rehearsal-http.mjs rehearsal-supabase.mjs signed-setup-preview.mjs setup-route-policy.mjs; do
  git show "$approved_sha:$bundle_rel/$f" >"$proof/$f"
done
# The independent operator uses the private file only after same-origin
# authenticated/anonymous smoke tests; never print it or upload it wholesale.
launch_phase=private_listener
echo "Ephemeral operator folder: $private_root"
timeout -s TERM 25m "$launch_node" "$proof/codespace-setup-entry.mjs" serve "$scope" "$CODESPACE_NAME" \
  "$private_root/local-status.env" "$private_root/login.json" 3>&- 4>"$private_root/listener.failure" &
app_pid=$!
wait "$app_pid"
app_pid=
