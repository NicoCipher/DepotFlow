import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { approvedAuthority } from "./authority.mjs";
const require = createRequire(import.meta.url);
const { dsnCoordinates } = require("./egress-policy.cjs");
const { safeDiagnostic } = require("./diagnostics.cjs");

export function verifyFixture(fixture, authority) {
  const proof = path.join(fixture, "fixture-proof");
  const value = JSON.parse(fs.readFileSync(path.join(proof, "build-authority.json"),"utf8"));
  if (value.run !== authority.run || value.sha !== authority.sha ||
      !fs.existsSync(path.join(fixture, ".next/BUILD_ID")) ||
      ["run-once.lock","ingest-post-once.lock","build-network.log"].some(n=>fs.existsSync(path.join(proof,n))))
    throw new Error("Synthetic build not proved or one-shot consumed");
}

export async function sendApproved({env,actualHead,fixture,readSecret,verify=verifyFixture,invoke=invokeDriver}) {
  const authority = approvedAuthority(env,actualHead);
  verify(fixture,authority);
  // No reading/passing the DSN or invoking the driver until every guard passes.
  let dsn = readSecret();
  dsnCoordinates(dsn,authority.project);
  try { return await invoke(fixture,authority.project,dsn); }
  finally { dsn=undefined; }
}

export function sanitizedDriverOutput(value, childCode=0, childSignal=null) {
  if (!value || typeof value!=="object") throw new Error();
  const statuses=Array.isArray(value.ingest_http_statuses)?value.ingest_http_statuses:[];
  if (statuses.some(x=>!Number.isInteger(x)||x<100||x>599)||statuses.length>1) throw new Error();
  for(const k of ["ingest_post_attempts","unexpected_requests_blocked","synthetic_provider_calls"])
    if(!Number.isSafeInteger(value[k])||value[k]<0)throw new Error();
  const diagnostics=Array.isArray(value.network_diagnostics)
    ?value.network_diagnostics.slice(0,4).map(safeDiagnostic):[];
  const accepted=childCode===0&&childSignal===null&&value.delivery_status==="accepted_by_ingest_unconfirmed_in_project" &&
    value.ingest_post_attempts===1&&statuses.length===1&&statuses[0]>=200&&statuses[0]<300&&
    value.route_http===500&&value.unexpected_requests_blocked===0&&value.synthetic_provider_calls===0;
  return {
    route_http:Number.isInteger(value.route_http)&&value.route_http>=100&&value.route_http<=599?value.route_http:null,
    ingest_post_attempts:value.ingest_post_attempts,
    ingest_http_statuses:statuses,
    unexpected_requests_blocked:value.unexpected_requests_blocked,
    synthetic_provider_calls:value.synthetic_provider_calls,
    network_diagnostics:diagnostics,
    delivery_status:accepted?"accepted_by_ingest_unconfirmed_in_project":"uncertain_or_failed_do_not_retry",
    must_not_repeat:true,
  };
}

export function invokeDriver(fixture, project, dsn) {
  return new Promise((resolve,reject)=>{
    const proof=path.join(fixture,"fixture-proof");
    const child=spawn(process.execPath, [path.join(proof,"send-one.mjs"),"--send-one-approved-synthetic",project], {
      cwd:fixture,
      env:{
        PATH:process.env.PATH,
        HOME:path.join(fixture,"fixture-home"),
        NEXT_TELEMETRY_DISABLED:"1",
        NODE_OPTIONS:"--require="+path.join(fixture,"build-netguard.cjs"),
        DF_NETWORK_PROOF:path.join(proof,"driver-network.log"),
      },
      detached:true,
      stdio:["pipe","pipe","ignore"],
    });
    let output="", tooLong=false;
    function stop() { try { process.kill(-child.pid,"SIGKILL"); } catch {} }
    const timer=setTimeout(stop,50000);
    child.stdin.on("error",()=>{}); // fail closed on missing/closed receiver
    child.stdin.end(dsn+"\n");
    child.stdout.on("data",chunk=>{
      if(tooLong)return;
      output+=chunk.toString("utf8");
      if(output.length>16384){tooLong=true;output="";stop();}
    });
    child.once("error",()=>{clearTimeout(timer);reject(new Error("Synthetic driver failed; do not retry"));});
    child.once("close",(code,signal)=>{
      clearTimeout(timer);
      try{
        if(tooLong||fs.existsSync(path.join(proof,"driver-network.log")))throw new Error();
        resolve(sanitizedDriverOutput(JSON.parse(output),code,signal));
      }catch{reject(new Error("Synthetic outcome unknown; do not retry"));}
    });
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const head=execFileSync("git",["rev-parse","HEAD"],{
      encoding:"utf8",stdio:["ignore","pipe","ignore"],
      env:{PATH:process.env.PATH,HOME:process.env.HOME},
    }).trim();
    const fixture=path.join(process.env.RUNNER_TEMP,"depotflow-sentry-hosted");
    const output=await sendApproved({
      env:process.env,actualHead:head,fixture,
      readSecret:()=>{const secret=process.env.DF_TEST_DSN;delete process.env.DF_TEST_DSN;return secret;},
    });
    console.log(JSON.stringify(output));
    if(output.delivery_status!=="accepted_by_ingest_unconfirmed_in_project")process.exitCode=1;
  }catch{
    delete process.env.DF_TEST_DSN;
    console.error("Synthetic send refused or unconfirmed. Do not retry.");
    process.exitCode=1;
  }
}
