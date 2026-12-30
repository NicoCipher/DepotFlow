import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const original = new URL("./launch-codespace-setup.sh", import.meta.url);
const sha = "a".repeat(40);
const canary = "raw-private-fixture-value";
const shellPath = "/usr/bin:/bin";
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";

test("the exact launcher refuses a missing scope with phase-only output", () => {
  const r = spawnSync("bash", [original.pathname], { env: { PATH: shellPath }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "DEPOTFLOW_SETUP_FAILED phase=scope_preflight\n");
});

for (const scenario of [
  { phase: "scope_preflight", code: 1 },
  { phase: "dependency_install", code: 7 },
  { phase: "local_stack_start", code: 9 },
  { phase: "private_listener", code: 17, receipt: "listener login_write_failed\n", accepted: true },
  { phase: "local_status", code: 19, receipt: "local_status record_publish_failed\n", accepted: true },
  { phase: "private_listener", code: 18, receipt: "listener login_write_failed\n" + canary + "\n", accepted: false },
]) {
  test("phase-only " + scenario.phase + " error preserves refusal and cleanup", (t) => {
    const stagedListener = scenario.phase === "private_listener";
    const captureFailure = scenario.phase === "local_status";
    const needsStack = stagedListener || captureFailure;
    const basicLine = "DEPOTFLOW_SETUP_FAILED phase=" + scenario.phase;
    const nodeLine = captureFailure?"DEPOTFLOW_SETUP_NODE_FAILED phase=local_status reason=record_publish_failed":
      "DEPOTFLOW_SETUP_NODE_FAILED phase=listener reason=login_write_failed";
    const root = mkdtempSync(join(tmpdir(), "depotflow-launch-test-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, "validation/phone_alerts_v1/transport/private-launch");
    const binDir = join(root, "bin");
    const fixture = join(root, "fixture");
    const reported = join(root, "reported");
    const observedPath = join(root, "workspace");
    t.after(() => {
      if (!existsSync(observedPath)) return;
      const staged = readFileSync(observedPath, "utf8").trim();
      if (/^\/tmp\/depotflow-android-private-[a-zA-Z0-9]{8}$/.test(staged)) {
        rmSync(staged, { recursive: true, force: true });
      }
    });
    const stopSawReport = join(root, "stopped");
    const scope = join(root, "scope.json");
    mkdirSync(dir, { recursive: true });
    mkdirSync(binDir);
    mkdirSync(join(fixture, "supabase/migrations"), { recursive: true });
    mkdirSync(join(fixture, "supabase/tests/business-browser"), { recursive: true });
    writeFileSync(join(fixture, "package.json"), "{}");
    writeFileSync(join(fixture, "package-lock.json"), "{}");
    writeFileSync(join(fixture, "supabase/tests/business-browser/config.toml"), 'project_id = "depotflow-business-browser-ci"\n');
    for (let i = 0; i < 101; i++) writeFileSync(join(fixture, "supabase/migrations", i + ".sql"), "");
    writeFileSync(scope, "{}", { mode: 0o600 });

    // Relocate only the lock file so this test cannot touch anyone's launch
    // lock. All gates, phase handling, and disposable cleanup are unchanged.
    const source = readFileSync(original, "utf8");
    const lock = "exec 9>/tmp/depotflow-private-android-setup.lock";
    assert.ok(source.includes(lock));
    const launcher = join(dir, "launch-codespace-setup.sh");
    writeFileSync(launcher, source.replace(lock, "exec 9>" + quote(join(root, "lock"))));
    copyFileSync(new URL("./prepare-isolated-preview-db.sh", import.meta.url),
      join(dir, "prepare-isolated-preview-db.sh"));

    const bin = (name, body) => writeFileSync(join(binDir, name), "#!/bin/bash\n" + body + "\n", { mode: 0o700 });
    const leakAndExit = (status) => "echo " + quote(canary) + " >&2; exit " + status;
    const archive = "exec tar -c -C " + quote(fixture) + " .";
    bin("git", [
      'case "$1:$2" in', "remote:*) echo https://github.com/NicoCipher/DepotFlow ;;",
      "rev-parse:HEAD) echo " + sha + " ;;",
      "rev-parse:--show-toplevel) echo " + quote(root) + " ;;",
      "cat-file:*|diff:*) exit 0 ;;", "show:*) echo fixture ;;", "archive:*) " + archive + " ;;",
      "*) exit 87 ;;", "esac",
    ].join("\n"));
    bin("gh", "echo NicoCipher");
    bin("node", [
      'case "$2" in',
      "verify) " + (scenario.phase === "scope_preflight" ? leakAndExit(5) : "echo " + sha) + " ;;",
      "ports) exit 0 ;;",
      "capture-status) cat >/dev/null; " + (captureFailure ? "printf %s " + quote(scenario.receipt) + " >&4; " + leakAndExit(scenario.code) : "exit 0") + " ;;",
      "serve) " + (stagedListener ? "printf %s " + quote(scenario.receipt) + " >&4; " + leakAndExit(scenario.code) : "exit 88") + " ;;",
      "*) exit 88 ;;", "esac",
    ].join("\n"));
    bin("jq", 'if [[ "$2" == .pin.sha ]]; then echo ' + sha + '; else echo 4102444800000; fi');
    bin("npm", scenario.phase === "dependency_install" ? leakAndExit(7) : "exit 0");
    bin("mktemp", [
      'dir=$(/usr/bin/mktemp "$@") || exit 1',
      'printf "%s\\n" "$dir" >' + quote(observedPath),
      'printf "%s\\n" "$dir"',
    ].join("\n"));
    const db = "supabase_db_depotflow-private-android-setup";
    const kong = "supabase_kong_depotflow-private-android-setup";
    bin("ss","exit 0");
    bin("psql", 'if [[ "$*" == *server_version_num* ]]; then echo 17; fi');
    bin("docker", [
      'case "$1:$2" in', "network:inspect) exit 1 ;;",
      "ps:--filter) printf '%s\\n' " + db + " " + kong + " ;;",
      "port:" + db + ") echo '5432/tcp -> 127.0.0.1:54322' ;;",
      "port:" + kong + ") echo '8000/tcp -> 127.0.0.1:54321' ;;",
      "network:create|network:rm|info:*|ps:*|volume:*) exit 0 ;;", "*) exit 89 ;;", "esac",
    ].join("\n"));
    bin("npx", [
      'case "$3" in', "start) " + (needsStack ? "exit 0" : leakAndExit(9)) + " ;;",
      "status) echo fixture ;;",
      "stop) grep -qx " + quote(scenario.accepted ? nodeLine : basicLine)
        + " " + quote(reported) + " && echo ok >" + quote(stopSawReport) + " ;;",
      "*) exit 90 ;;", "esac",
    ].join("\n"));

    const stderr = openSync(reported, "w");
    let r;
    try {
      r = spawnSync("bash", [launcher, scope], {
        env: {
          PATH: binDir + ":" + shellPath, CODESPACES: "true", CODESPACE_NAME: "fixture",
          GITHUB_REPOSITORY: "NicoCipher/DepotFlow",
        },
        encoding: "utf8", stdio: ["ignore", "pipe", stderr], timeout: 15_000,
      });
    } finally {
      closeSync(stderr);
    }
    assert.ifError(r.error);
    assert.equal(r.status, scenario.code);
    if(stagedListener)assert.match(r.stdout,/^Ephemeral operator folder: \/tmp\/depotflow-android-private-[A-Za-z0-9]{8}\n$/);
    else assert.equal(r.stdout, "");
    assert.equal(readFileSync(reported, "utf8"), basicLine + "\n" + (scenario.accepted ? nodeLine + "\n" : ""));
    if (scenario.phase === "scope_preflight") {
      assert.equal(existsSync(observedPath), false);
    } else {
      assert.equal(existsSync(readFileSync(observedPath, "utf8").trim()), false);
    }
    if (scenario.phase === "local_stack_start" || needsStack) assert.equal(readFileSync(stopSawReport, "utf8"), "ok\n");
  });
}
