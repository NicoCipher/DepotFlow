import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REPOSITORY, REF, WORKFLOW_REF, preflightAuthority, approvedAuthority } from "./authority.mjs";
import { sendApproved, verifyFixture, sanitizedDriverOutput } from "./hosted-send.mjs";

const SHA="1".repeat(40), RUN="123456789", PROJECT="987";
const env={
  GITHUB_REPOSITORY:REPOSITORY, GITHUB_EVENT_NAME:"workflow_dispatch", GITHUB_REF:REF,
  GITHUB_WORKFLOW_REF:WORKFLOW_REF,GITHUB_WORKFLOW_SHA:SHA,GITHUB_SHA:SHA,
  GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:RUN,
  DF_APPROVED_RUN_ID:RUN,DF_APPROVED_SHA:SHA,DF_APPROVED_PROJECT_ID:PROJECT,
};
const syntheticDsn="https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/"+PROJECT;
const invalid=[
  { GITHUB_REPOSITORY:"other/DepotFlow" },
  { GITHUB_EVENT_NAME:"pull_request" },
  { GITHUB_EVENT_NAME:"push" },
  { GITHUB_REF:"refs/heads/main" },
  { GITHUB_REF:"refs/heads/cipher/depotflow-sentry-server-dec25" },
  { GITHUB_WORKFLOW_REF:REPOSITORY+"/.github/workflows/other.yml@"+REF },
  { GITHUB_WORKFLOW_SHA:"2".repeat(40) },
  { GITHUB_RUN_ATTEMPT:"2" },
  { GITHUB_RUN_ID:"123456790" }, // distinct new dispatch, not a rerun
  { GITHUB_SHA:"3".repeat(40), GITHUB_WORKFLOW_SHA:"3".repeat(40) },
  { DF_APPROVED_RUN_ID:"" },
  { DF_APPROVED_RUN_ID:"wrong" },
  { DF_APPROVED_SHA:"" },
  { DF_APPROVED_SHA:"4".repeat(40) },
  { DF_APPROVED_PROJECT_ID:"" },
  { DF_APPROVED_PROJECT_ID:"other" },
];

test("public preflight and independent protected run authorization bind exact context",()=>{
  assert.deepEqual(preflightAuthority(env,SHA),{run:RUN,sha:SHA});
  assert.deepEqual(approvedAuthority(env,SHA),{run:RUN,sha:SHA,project:PROJECT});
  assert.throws(()=>approvedAuthority(env,"5".repeat(40)));
  for(const update of invalid)assert.throws(()=>approvedAuthority({...env,...update},SHA));
  assert.throws(()=>approvedAuthority({...env,GITHUB_SHA:"6".repeat(40),GITHUB_WORKFLOW_SHA:"6".repeat(40)},"6".repeat(40)));
});

test("all unauthorized contexts and stale/consumed fixture refuse before secret access",async()=>{
  let reads=0,invokes=0,checks=0;
  const options={
    actualHead:SHA,fixture:"local-test",
    readSecret:()=>{reads++;return syntheticDsn;},
    verify:()=>{checks++;},
    invoke:async()=>{invokes++;},
  };
  for(const update of invalid)await assert.rejects(()=>sendApproved({...options,env:{...env,...update}}));
  await assert.rejects(()=>sendApproved({...options,env,actualHead:"7".repeat(40)}));
  assert.deepEqual([reads,invokes,checks],[0,0,0]);
  await assert.rejects(()=>sendApproved({...options,env,verify:()=>{throw new Error("Consumed");}}));
  assert.deepEqual([reads,invokes],[0,0]);
});

test("authorized fixture invokes once with correct project; wrong/missing DSN never invokes",async()=>{
  let reads=0, calls=0;
  const opts={
    env,actualHead:SHA,fixture:"local-test",verify:()=>{},
    readSecret:()=>{reads++;return syntheticDsn;},
    invoke:async(fixture,project,dsn)=>{
      calls++;assert.equal(fixture,"local-test");assert.equal(project,PROJECT);
      assert.equal(dsn,syntheticDsn);
      return {delivery_status:"simulated-only"};
    }
  };
  assert.deepEqual(await sendApproved(opts),{delivery_status:"simulated-only"});
  assert.deepEqual([reads,calls],[1,1]);
  await assert.rejects(()=>sendApproved({...opts,readSecret:()=>undefined}));
  await assert.rejects(()=>sendApproved({...opts,readSecret:()=>syntheticDsn.replace("/"+PROJECT,"/999")}));
  assert.equal(calls,1);
});

test("build witness from another run or SHA and either consumed lock forbid secret send",()=>{
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),"df-hosted-gate-"));
  try{
    fs.mkdirSync(path.join(fixture,"fixture-proof"));fs.mkdirSync(path.join(fixture,".next"));
    fs.writeFileSync(path.join(fixture,".next/BUILD_ID"),"synthetic-build");
    const witness=path.join(fixture,"fixture-proof/build-authority.json");
    fs.writeFileSync(witness,JSON.stringify({run:RUN,sha:SHA}));
    assert.doesNotThrow(()=>verifyFixture(fixture,{run:RUN,sha:SHA}));
    assert.throws(()=>verifyFixture(fixture,{run:"123456790",sha:SHA}));
    for(const marker of ["run-once.lock","ingest-post-once.lock","build-network.log"]){
      const file=path.join(fixture,"fixture-proof",marker);
      fs.writeFileSync(file,"synthetic");
      assert.throws(()=>verifyFixture(fixture,{run:RUN,sha:SHA}));
      fs.unlinkSync(file);
    }
    assert.throws(()=>verifyFixture(fixture,{run:RUN,sha:"2".repeat(40)}));
  }finally{fs.rmSync(fixture,{recursive:true,force:true});}
});

test("branch-only manual workflow with one final DSN-bearing gated step and preview off",()=>{
  const y=fs.readFileSync(".github/workflows/verify-app.yml","utf8");
  assert.match(y,/^on:\n  workflow_dispatch: \{\}$/m);
  assert.doesNotMatch(y,/^\s+(push|pull_request|schedule):/m);
  assert.equal((y.match(/github\.run_attempt == 1/g)||[]).length,2);
  assert.equal((y.match(/persist-credentials: false/g)||[]).length,2);
  assert.match(y,/permissions:\n  contents: read/);
  assert.match(y,/environment:\n      name: depotflow-sentry-hosted-once-dec25\n      deployment: false/);
  assert.equal((y.match(/secrets\.DF_SENTRY_TEST_DSN_DEC25/g)||[]).length,1);
  const gate=y.indexOf("id: authority"),build=y.indexOf("Build disposable loopback fixture"),send=y.indexOf("Send the single independently approved");
  assert(gate>0&&build>gate&&send>build);
  assert(y.indexOf("secrets.DF_SENTRY_TEST_DSN_DEC25")>send);
  assert.match(y.slice(send),/if: steps\.authority\.outputs\.approved == 'true'/);
  assert.doesNotMatch(y,/upload-artifact|actions\/cache|\bcache:|id-token:|write-all|secrets\.DEPOTFLOW_PRODUCTION/);
  const cfg=JSON.parse(fs.readFileSync("vercel.json","utf8"));
  assert.equal(cfg.git.deploymentEnabled[REF.replace("refs/heads/","")],false);
  assert.equal(cfg.git.deploymentEnabled["cipher/depotflow-sentry-server-dec25"],false);
});

test("hosted output strips untrusted fields and never upgrades abnormal child exit to accepted",()=>{
  const canary="DSN_KEY_CUSTOMER_PAYMENT_SHOULD_NOT_LEAK";
  const input={
    route_http:500,ingest_post_attempts:1,ingest_http_statuses:[200],unexpected_requests_blocked:0,synthetic_provider_calls:0,
    delivery_status:"accepted_by_ingest_unconfirmed_in_project",network_diagnostics:[{category:canary,code:canary},{code:canary},{code:canary,category:undefined},{}],
    secret:canary,url:canary,stderr:canary,
  };
  const result=sanitizedDriverOutput(input);
  assert.equal(result.delivery_status,"accepted_by_ingest_unconfirmed_in_project");
  assert(!JSON.stringify(result).includes(canary));
  assert.deepEqual(result.network_diagnostics,Array(4).fill({category:"unknown",code:"OTHER"}));
  assert.equal(sanitizedDriverOutput(input,1,null).delivery_status,"uncertain_or_failed_do_not_retry");
  assert.equal(sanitizedDriverOutput(input,null,"SIGKILL").delivery_status,"uncertain_or_failed_do_not_retry");
  assert.equal(sanitizedDriverOutput({...input,ingest_post_attempts:2}).delivery_status,"uncertain_or_failed_do_not_retry");
  assert.throws(()=>sanitizedDriverOutput({...input,ingest_http_statuses:[200,200]}));
});
