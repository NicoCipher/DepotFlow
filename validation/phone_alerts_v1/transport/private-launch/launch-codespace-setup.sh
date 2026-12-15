#!/usr/bin/env bash
# Test-only. Exact approved creator-private Codespace with reviewed operator
# scope receipt. Requires a pre-existing private app forward; never opens one.
set -Eeuo pipefail
umask 077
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
exec 9>/tmp/depotflow-private-android-setup.lock
flock -n 9
private_root=$(mktemp -d /tmp/depotflow-android-private-XXXXXXXX)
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
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# shellcheck source=prepare-isolated-preview-db.sh
source "$bundle/prepare-isolated-preview-db.sh"
disposable_preset
( cd "$private_root/source" && scrubbed npm ci --ignore-scripts --no-audit --no-fund ) \
  >"$private_root/dependencies.log" 2>&1
start_disposable_db
stack_cli status -o env > "$private_root/local-status.env" 2>/dev/null
[[ -s "$private_root/local-status.env" ]]
proof="$private_root/source/setup"
mkdir -p "$proof"
for f in codespace-setup-entry.mjs codespace-preflight.mjs timed-private-listener.mjs \
  private-app-origin.mjs rehearsal-http.mjs rehearsal-supabase.mjs signed-setup-preview.mjs setup-route-policy.mjs; do
  git show "$approved_sha:$bundle_rel/$f" >"$proof/$f"
done
# The independent operator uses the private file only after same-origin
# authenticated/anonymous smoke tests; never print it or upload it wholesale.
echo "Ephemeral operator folder: $private_root"
timeout -s TERM 25m "$launch_node" "$proof/codespace-setup-entry.mjs" serve "$scope" "$CODESPACE_NAME" \
  "$private_root/local-status.env" "$private_root/login.json" &
app_pid=$!
wait "$app_pid"
app_pid=
