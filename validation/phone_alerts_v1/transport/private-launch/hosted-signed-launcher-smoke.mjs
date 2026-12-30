// Disposable GitHub-hosted proof only. Uses the unchanged base launcher and
// real loopback Supabase/Auth. Fixture metadata is not proof of a GitHub tunnel.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP, GITHUB_WORKSPACE, GITHUB_REPOSITORY,
  DEPOTFLOW_SETUP_STACK_SMOKE, DEPOTFLOW_LAUNCH_PROOF_SHA } = process.env;
assert.equal(GITHUB_ACTIONS, "true");
assert.equal(RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(GITHUB_REPOSITORY, "NicoCipher/DepotFlow");
assert.equal(DEPOTFLOW_SETUP_STACK_SMOKE, "DISPOSABLE_HOSTED_RUNNER_ONLY");
assert.match(RUNNER_TEMP, /^\/home\/runner\/.+/);
assert.match(DEPOTFLOW_LAUNCH_PROOF_SHA, /^[a-f0-9]{40}$/);
const checkout = realpathSync(join(GITHUB_WORKSPACE, "launcher-under-test"));
assert.equal(checkout, join(realpathSync(GITHUB_WORKSPACE), "launcher-under-test"));
const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"], timeout: 8_000 }).trim();
assert.equal(git("rev-parse", "HEAD"), DEPOTFLOW_LAUNCH_PROOF_SHA);
assert.equal(git("status", "--porcelain"), "");
const script = join(checkout, "validation/phone_alerts_v1/transport/private-launch/launch-codespace-setup.sh");

const proof = mkdtempSync(join(RUNNER_TEMP, "depotflow-full-launch-proof-"));
const bin = join(proof, "bin");
const home = join(proof, "home");
const scopeFile = join(proof, "scope.json");
const portsFile = join(proof, "ports.json");
const name = "depotflow-disposable-ci-" + DEPOTFLOW_LAUNCH_PROOF_SHA.slice(0, 12);
const host = name + "-3167.app.github.dev";
const origin = "https://" + host;
const preview = "/_depotflow/phone-alerts/preview";
const phasePattern = /^DEPOTFLOW_SETUP_FAILED phase=(?:scope_preflight|local_lease|private_workspace|source_snapshot|dependency_install|local_stack_preflight|local_bridge_create|local_stack_start|local_bindings|local_migrations|local_status|private_entry_staging|private_listener)$/m;
const ok = (condition, message) => { if (!condition) throw Error(message); };
let child, completion, outcome;
let operatorFolder;
let output = "", failure = "";
let passed = false;

function local(path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    // No DNS, TLS, proxy, hosts override, or GitHub network request. The real
    // listener must still accept the exact pinned Host/Origin on loopback.
    const req = request({ host: "127.0.0.1", port: 3167, path,
      method: body === undefined ? "GET" : "POST",
      headers: { Host: host, ...headers }, timeout: 6_000 }, (res) => {
      const chunks = [];
      let count = 0;
      res.on("error", reject);
      res.on("data", (chunk) => {
        count += chunk.length;
        if (count > 12_288) res.destroy(Error("Unexpected preview size"));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(Error("Loopback request timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

async function waitFor(text, timeout, predicate) {
  const expiry = Date.now() + timeout;
  while (Date.now() < expiry) {
    if (await predicate()) return;
    await delay(200);
  }
  throw Error(text);
}

try {
  mkdirSync(bin, { mode: 0o700 });
  mkdirSync(home, { mode: 0o700 });
  const now = Date.now(), until = now + 23 * 60_000;
  const writePorts = (visibility) => writeFileSync(portsFile,
    JSON.stringify([{ sourcePort: 3167, visibility, browseUrl: origin }]), { mode: 0o600 });
  writePorts("private");
  // Exactly two fixture commands. No passthrough to GitHub or ambient tokens.
  writeFileSync(join(bin, "gh"), [
    "#!/bin/bash", "set -eu",
    'if [[ $# == 4 && "$*" == "api user --jq .login" ]]; then echo NicoCipher; exit 0; fi',
    'if [[ $# == 6 && "$*" == "codespace ports --codespace $FIXTURE_NAME --json browseUrl,sourcePort,visibility" ]]; then',
    '  exec cat -- "$FIXTURE_PORTS"', "fi", "exit 99", "",
  ].join("\n"), { mode: 0o700 });
  writeFileSync(scopeFile, JSON.stringify({
    pin: { kind: "setup-only", repo: GITHUB_REPOSITORY, owner: "NicoCipher",
      sha: DEPOTFLOW_LAUNCH_PROOF_SHA, name, until },
    github: { name, owner: "NicoCipher", repo: GITHUB_REPOSITORY, visibility: "private",
      cores: 2, state: "Available", checkedAt: now },
    billing: { owner: "NicoCipher", product: "Codespaces", overageBlocked: true, paidBudgetCents: 0,
      includedCoreMinutesRemaining: 46, includedStorageHeadroomConfirmed: true, checkedAt: now },
    runtime: { sha: DEPOTFLOW_LAUNCH_PROOF_SHA, setupOnlyIsolated: true, editorForwardingDisabled: true },
  }), { mode: 0o600 });

  child = spawn("bash", [script, scopeFile], { cwd: checkout, detached: true,
    env: { PATH: bin + ":" + process.env.PATH, HOME: home, CI: "1",
      GITHUB_REPOSITORY, CODESPACES: "true", CODESPACE_NAME: name,
      GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev", FIXTURE_NAME: name,
      FIXTURE_PORTS: portsFile }, stdio: ["ignore", "pipe", "pipe"] });
  completion = new Promise((resolve) => {
    child.once("error", () => { outcome = { code: null }; resolve(); });
    child.once("close", (code) => { outcome = { code }; resolve(); });
  });
  child.stdout.on("data", (chunk) => { output = (output + chunk).slice(-12_288); });
  child.stderr.on("data", (chunk) => { failure = (failure + chunk).slice(-12_288); });

  await waitFor("private launcher readiness timeout", 16 * 60_000, () => {
    ok(!outcome, "private launcher refused setup");
    operatorFolder = output.match(/^Ephemeral operator folder: (\/tmp\/depotflow-android-private-[A-Za-z0-9]{8})$/m)?.[1];
    return Boolean(operatorFolder && output.split("\n").includes("SETUP_LISTENER_STARTED " + origin + "/sign-in"));
  });
  const file = join(operatorFolder, "login.json");
  ok((statSync(file).mode & 0o777) === 0o600, "private credential file permissions changed");
  const credentials = JSON.parse(readFileSync(file, "utf8"));
  ok(credentials.expiresAt === until, "unexpected fixture credential scope");
  ok((await local("/sign-in")).status === 200, "sign-in route is unavailable");
  ok((await local(preview)).status === 404, "anonymous preview was not denied");
  ok((await local("/sign-in", { Host: "127.0.0.1:3167" })).status === 404, "listener accepted an alias Host");

  const form = new URLSearchParams({ email: credentials.email, password: credentials.password }).toString();
  const content = { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(form) };
  ok((await local("/sign-in", { ...content, Origin: "https://invalid.example" }, form)).status === 404,
    "cross-origin login was not denied");
  const login = await local("/sign-in", { ...content, Origin: origin }, form);
  ok(login.status === 303 && login.headers.location === preview, "synthetic owner sign-in was not authorized");
  const cookies = login.headers["set-cookie"] ?? [];
  ok(cookies.length > 0 && cookies.every((c) => /^__Host-df-preview-/.test(c) && /; Secure\b/.test(c) &&
    /; HttpOnly\b/.test(c) && /; SameSite=Strict\b/i.test(c) && !/; Domain=/i.test(c)),
    "synthetic session cookie escaped its host-only scope");
  const session = { Cookie: cookies.map((c) => c.split(";")[0]).join("; ") };
  const signed = await local(preview, session);
  ok(signed.status === 200 && signed.body.includes("<h1>Phone alerts</h1>") &&
    signed.body.includes("Test depot") && signed.body.includes("Setup only. No alerts will be sent."),
    "exact signed preview did not render");
  ok(signed.headers["permissions-policy"]?.includes("push=()") &&
    signed.headers["content-security-policy"]?.includes("default-src 'none'") &&
    !/<script\b|serviceWorker|requestPermission/i.test(signed.body),
    "setup page is not inert");
  for (const path of ["/service-worker.js", "/manifest.webmanifest", "/api/notifications", "/stock"]) {
    ok((await local(path, session)).status === 404, "outside route was enabled");
  }

  // A mocked loss of private metadata is consumed by the real evidence
  // supervisor. It must close even with the earlier valid synthetic session.
  writePorts("public");
  await waitFor("listener remained reachable after private port evidence expired", 12_000, async () => {
    try { await local(preview, session); return false; }
    catch (error) { if (error?.code === "ECONNREFUSED") return true;
      if (error?.code === "ECONNRESET") return false;
      throw error; }
  });
  await waitFor("launcher did not tear down its staged files", 90_000, () => Boolean(outcome));
  ok(outcome.code === 0 && !existsSync(operatorFolder), "launcher cleanup did not finish safely");
  passed = true;
} catch (error) {
  // Never dump exceptions with response bodies, raw logs, or cookies.
  const phase = failure.match(phasePattern)?.[0];
  if (phase) console.error(phase);
  const allowed = new Set(["private launcher readiness timeout", "private launcher refused setup",
    "synthetic owner sign-in was not authorized", "exact signed preview did not render",
    "listener remained reachable after private port evidence expired", "launcher cleanup did not finish safely"]);
  console.error(allowed.has(error?.message) ? error.message : "Disposable signed launcher proof refused");
  process.exitCode = 1;
} finally {
  if (child?.pid && !outcome) {
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    if (completion) await Promise.race([completion, delay(90_000, undefined, { ref: false })]);
  }
  rmSync(proof, { recursive: true, force: true });
}
if (passed) console.log("PASS: original launcher, exact Host/Origin, disposable signed owner render, inert routes, and evidence-loss shutdown. No Codespace or push.");
