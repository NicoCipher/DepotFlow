// Entry of the sealed, disposable, read-only phone workload. stdout is
// solely the framed relay protocol. No host mounts or Docker socket.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, connect, isIPv4 } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { servePrivatePhoneRelay } from "./private-phone-app-relay.mjs";

const api="http://127.0.0.1:54321", app="http://127.0.0.1:3101";
function privatePeer(v){
  return typeof v==="string"&&isIPv4(v)&&
    /^(?:10[.]|192[.]168[.]|172[.](?:1[6-9]|2[0-9]|3[01])[.])/.test(v);
}
function connectPeer(port,peer,target){
  return new Promise((resolve,reject)=>{
    const server=createServer(client=>{
      const outside=connect({host:peer,port:target});
      client.on("error",()=>outside.destroy());
      outside.on("error",()=>client.destroy());
      client.on("close",()=>outside.destroy());
      outside.on("close",()=>client.destroy());
      client.pipe(outside).pipe(client);
    });
    server.once("error",reject);
    server.listen(port,"127.0.0.1",()=>resolve(server));
  });
}
servePrivatePhoneRelay(async (boot,scope)=>{
  assert.equal(process.pid,1);
  assert.equal(process.getuid(),65534);
  const cap=readFileSync("/proc/self/status","utf8");
  assert.ok(/^CapEff:\s+0+$/m.test(cap)&&/^NoNewPrivs:\s+1$/m.test(cap));
  assert.ok(!existsSync("/var/run/docker.sock")&&!existsSync("/workspace"));
  assert.equal(process.env.GITHUB_TOKEN,undefined);
  assert.equal(readFileSync("/proc/net/route","utf8").split("\n").some(r=>r.trim().split(/\s+/)[1]==="00000000"),false);
  assert.ok(boot&&privatePeer(boot.auth)&&privatePeer(boot.db)&&boot.auth!==boot.db);
  assert.ok(/^sb_publishable_[A-Za-z0-9_-]+$/.test(boot.publicKey??""));
  assert.ok(/^df_enroll_[a-f0-9]{12}$/.test(boot.role??"")&&/^[A-Za-z0-9_-]{43}$/.test(boot.password??"")&&
    /^fixture_[a-f0-9]{24}$/.test(boot.pin??"")&&/^[A-Za-z0-9_-]{43}$/.test(boot.sealKey??""));
  await Promise.all([connectPeer(54321,boot.auth,8000),connectPeer(54322,boot.db,5432)]);
  const fixture=scope.origin==="http://127.0.0.1:3167";
  const child=spawn(process.execPath,["/app/server.js"],{cwd:"/app",stdio:["ignore","pipe","pipe"],env:{
    PATH:"/runtime",HOME:"/tmp",NODE_ENV:"production",HOSTNAME:"127.0.0.1",PORT:"3101",
    NEXT_TELEMETRY_DISABLED:"1",
    API_URL:api,NEXT_PUBLIC_SUPABASE_URL:api,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:boot.publicKey,
    ...(fixture?{GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",
      DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE:"I_VERIFY_SYNTHETIC_WRITES_ONLY",
      DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY:"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",
      DEPOTFLOW_PHONE_INGRESS_PROOF:"I_VERIFY_DISPOSABLE_3167_GATE",
    }:{DEPOTFLOW_OPERATOR_PHONE_ORIGIN:scope.origin}),
    DEPOTFLOW_TEST_PHONE_PRIVATE_DB:"127.0.0.1:54322",
    DEPOTFLOW_TEST_PHONE_DB_LOGIN:boot.role,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:boot.password,
    DEPOTFLOW_TEST_PHONE_PIN:boot.pin,DEPOTFLOW_TEST_PHONE_SEAL_KEY:boot.sealKey,
  }});
  // Never emit V8/app logs on the capability channel, even on app failure.
  child.stdout.resume();child.stderr.resume();
  child.on("error",()=>process.exit(1));
  child.once("close",()=>process.exit(1));
  process.on("SIGTERM",()=>{child.kill("SIGTERM");process.exit(0);});
  for(let elapsed=0;elapsed<22_000;elapsed+=250){
    try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(600)})).ok)return;}catch{}
    await delay(250);
  }
  throw Error("Private built app not ready");
});
