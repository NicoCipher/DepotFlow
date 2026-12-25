import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url);
const {dsnCoordinates}=require("./egress-policy.cjs");
const {safeDiagnostic}=require("./diagnostics.cjs");
const {pinCa}=require("./approved-ca.cjs");
const args=process.argv.slice(2);
if(![2,5].includes(args.length) || args[0]!=="--send-one-approved-synthetic" || !/^\d+$/.test(args[1]) || (args.length===5 && args[2]!=="--approved-ca")) {
  console.error("Refused: explicit single-event flag and separately verified project ID required.");process.exit(2);
}
const project=args[1], fixture=process.cwd(), proof=path.join(fixture,"fixture-proof");
let buf="";
for await(const chunk of process.stdin){buf+=chunk.toString("utf8");if(buf.length>65536){console.error("Refused: input limit.");process.exit(2);}}
let dsn;
try {
  const raw=buf.trim();buf="";
  if(raw.startsWith("https://")) dsn=raw;
  else {
    const v=JSON.parse(raw);
    const entries=Array.isArray(v)?v:Array.isArray(v?.data)?v.data:Array.isArray(v?.items)?v.items:[];
    const active=entries.filter(x=>x?.isActive===true);
    if(active.length!==1)throw new Error();
    dsn=typeof active[0].dsn==="string"?active[0].dsn:active[0].dsn?.public;
  }
  dsnCoordinates(dsn,project);
} catch { console.error("Refused: no unique active DSN matching the approved project.");process.exit(2); }
const lock=path.join(proof,"run-once.lock"), posts=path.join(proof,"ingest-post-once.lock"), status=path.join(proof,"ingest-status.jsonl");
try { fs.closeSync(fs.openSync(lock,"wx",0o600)); } catch { console.error("Refused: one-shot already consumed. Do not retry.");process.exit(2); }
let stagedCA;
try {
  if(args.length===5)stagedCA=pinCa(args[3],args[4],path.join(proof,"verified-public-ca.pem"));
} catch { console.error("Refused: separately approved CA provenance or contents failed verification; one-shot consumed, do not retry.");process.exit(2); }
const appPort=43128,mockPort=43127;
let mockRequests=0;
const mock=http.createServer((_req,res)=>{mockRequests++;res.writeHead(401);res.end("Disposable no-session fixture");});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const ready=()=>new Promise(resolve=>{const s=net.connect(appPort,"127.0.0.1");s.once("connect",()=>{s.destroy();resolve(true)});s.once("error",()=>resolve(false));});
let app,routeHttp=null,uncertain=false;
try {
  await new Promise((resolve,reject)=>mock.listen(mockPort,"127.0.0.1",resolve).once("error",reject));
  // Do not save server raw output: even unexpected library diagnostics are not public.
  app=spawn(process.execPath,["./node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(appPort)],{
    cwd:fixture,stdio:"ignore",
    env:{
      PATH:process.env.PATH, HOME:path.join(fixture,"fixture-home"),
      NODE_ENV:"production", VERCEL_ENV:"production", NEXT_TELEMETRY_DISABLED:"1",
      NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:"+mockPort,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_synthetic_fixture_only",
      DEPOTFLOW_SENTRY_DSN:dsn, DF_EXPECTED_PROJECT:project,
      NODE_OPTIONS:"--require="+path.join(proof,"event-egress.cjs"),
      ...(stagedCA?{NODE_EXTRA_CA_CERTS:stagedCA}:{}),
      DF_ATTEMPT_PROOF:status,DF_POST_ONCE:posts,
    }
  });
  dsn=undefined;
  let listening=false;
  for(let i=0;i<60;i++){if(app.exitCode!==null)break;if(await ready()){listening=true;break;}await pause(250);}
  if(!listening)throw new Error();
  const res=await fetch("http://127.0.0.1:"+appPort+"/api/monitoring-test-fixture", {
    redirect:"manual", signal:AbortSignal.timeout(12000)
  });
  routeHttp=res.status;await res.arrayBuffer();
  // Request hook already closes the ephemeral client. Brief bounded wait
  // permits status callback delivery, never issues a second route request.
  for(let i=0;i<25;i++){
    if(fs.existsSync(status)&&fs.readFileSync(status,"utf8").includes("ingest_http_status"))break;
    await pause(100);
  }
} catch { uncertain=true; }
finally{
  dsn=undefined;
  if(app){app.kill("SIGTERM");for(let i=0;i<20&&app.exitCode===null;i++)await pause(100);if(app.exitCode===null)app.kill("SIGKILL");}
  mock.close();
  if(stagedCA){try{fs.unlinkSync(stagedCA);}catch{/* public CA; never remove run locks */}}
}
let records=[];
try{records=fs.existsSync(status)?fs.readFileSync(status,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];}catch{uncertain=true;}
const attempts=records.filter(x=>x.kind==="ingest_post_attempt").length;
const statuses=records.filter(x=>x.kind==="ingest_http_status").map(x=>x.status);
const blocked=records.filter(x=>x.kind==="blocked").length;
const diagnostics=records.filter(x=>x.kind==="ingest_outcome_uncertain")
  .flatMap(x=>Array.isArray(x.diagnostic)?x.diagnostic.slice(0,4).map(safeDiagnostic):[{category:"unknown",code:"OTHER"}]);
const delivered=!uncertain&&attempts===1&&statuses.length===1&&statuses[0]>=200&&statuses[0]<300&&blocked===0&&routeHttp===500&&mockRequests===0;
console.log(JSON.stringify({route_http:routeHttp,ingest_post_attempts:attempts,ingest_http_statuses:statuses,unexpected_requests_blocked:blocked,synthetic_provider_calls:mockRequests,ca_pinned:args.length===5,network_diagnostics:diagnostics,delivery_status:delivered?"accepted_by_ingest_unconfirmed_in_project":"uncertain_or_failed_do_not_retry",must_not_repeat:true}));
if(!delivered)process.exitCode=1;
