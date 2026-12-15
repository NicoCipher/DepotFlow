// Build/start only in the already active, synthetic checkout Actions job.
// No fixture keys in the build environment; only restricted runtime fields.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

const api="http://127.0.0.1:54321";
const binary="node_modules/next/dist/bin/next";
function launch(args,env,timeout){
  const child=spawn(process.execPath,[binary,...args],{
    stdio:["ignore","pipe","pipe"],env,timeout,killSignal:"SIGTERM",
  });
  // Keep raw build and request traces private. A build might fail with an
  // underlying package/runtime diagnostic; only bounded phase/status output.
  child.stdout.resume();child.stderr.resume();
  const closed=once(child,"close");
  return {child,closed};
}
export async function buildDisposablePhoneArtifact(){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,api);
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.match(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,/^sb_publishable_/);
  const buildEnv={
    PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
    GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",DEPOTFLOW_PRIVATE_PILOT_BUILD:"I_VERIFY_DISPOSABLE_STANDALONE",
    NEXT_PUBLIC_SUPABASE_URL:api,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
  const build=launch(["build"],buildEnv,420_000);
  const [built]=await build.closed;
  if(built!==0)throw Error("Disposable phone pilot production build failed");
  console.log("PASS: exact isolated phone pilot app built without dev/HMR.");
}
