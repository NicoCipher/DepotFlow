// Build/start only in the already active, synthetic checkout Actions job.
// No fixture keys in the build environment; only restricted runtime fields.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const api="http://127.0.0.1:54321";
const app="http://127.0.0.1:3101";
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
export async function startBuiltDisposablePhoneApp(scopeEnv,guardTrace,ticket){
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
    NEXT_PUBLIC_SUPABASE_URL:api,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
  const build=launch(["build"],buildEnv,420_000);
  const [built]=await build.closed;
  if(built!==0)throw Error("Disposable phone pilot production build failed");
  console.log("PASS: exact isolated phone pilot app built without dev/HMR.");
  const a=spawn(process.execPath,[binary,"start","--hostname","127.0.0.1","--port","3101"],{
    stdio:["ignore","pipe","pipe"],env:{
      ...buildEnv,GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",API_URL:api,
      DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE:"I_VERIFY_SYNTHETIC_WRITES_ONLY",
      DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY:"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",
      DEPOTFLOW_PHONE_INGRESS_PROOF:"I_VERIFY_DISPOSABLE_3167_GATE",
      DEPOTFLOW_TEST_PHONE_PRIVATE_DB:"127.0.0.1:54322",
      ...scopeEnv,
    },
  });
  const assertNoTrace=guardTrace(a,ticket,{quiet:true});
  const closed=once(a,"close");
  const stop=async()=>{
    if(a.exitCode===null&&a.signalCode===null)a.kill("SIGTERM");
    const timer=setTimeout(()=>a.kill("SIGKILL"),4000);
    try{await closed;}finally{clearTimeout(timer);assertNoTrace();}
  };
  try{
    for(let i=0;i<80;i++){
      if(a.exitCode!==null||a.signalCode!==null)break;
      try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(1300)})).ok)return {stop,assertNoTrace};}catch{}
      await delay(250);
    }
    throw Error("Disposable built phone pilot app did not start");
  }catch(error){await stop();throw error;}
}
