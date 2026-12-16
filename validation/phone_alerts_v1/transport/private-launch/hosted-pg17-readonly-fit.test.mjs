import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPg17FitReadiness,probePg17FinalMarker,diagnosePg17ReadinessFailure,isolatedPg17Args,verifyPg17BeforeStart,verifyHostedPg17ReadonlyFit } from "./hosted-pg17-readonly-fit.mjs";

const id="sha256:"+"a".repeat(64), work="/home/runner/work/_temp/depotflow-launch-proof-a1234567/supabase-stage";
const dest="/etc/postgresql-custom/pgsodium_root.key", source=work+"/pg17-sodium-fixture.key";
const plan={expectedImageId:id,args:["create","--pull","never","--network","none","--name","depotflow-pg17-ro-mount-proof",
  "--label","org.depotflow.scope=private-phone-pg17-ro-fixture","--mount","type=bind,src="+source+",dst="+dest+",readonly",id]};
const opts={plan,source};
const pinned={image:id,state:"created",network:"none",logDriver:"none",ports:{},mounts:[
  {Type:"bind",Source:source,Destination:dest,RW:false},{Type:"volume",Source:"internal",Destination:"/var/lib/postgresql/data",RW:true},
]};
test("exact fit args use cached image ID only, no ports, no archive path or daemon log",()=>{
  const out=isolatedPg17Args(plan,work,"c1".repeat(8));
  assert.deepEqual(out.args.slice(0,5),["create","--pull","never","--network","none"]);
  assert.ok(out.args.includes(id)&&out.args.includes("--mount")&&out.args.includes("--env-file"));
  assert.ok(!out.args.some(x=>/^(?:--privileged|--port|-p|--publish|-v)$/u.test(x)));
  assert.ok(out.args.includes("none")&&out.args.includes("--log-driver"));
  assert.throws(()=>isolatedPg17Args({...plan,args:[...plan.args,"--privileged"]},work,"a1".repeat(8)));
});
test("actual inspection must show exactly one private read-only bind, verified image and no host ports",()=>{
  verifyPg17BeforeStart(pinned,opts);
  for(const bad of [{...pinned,image:"latest"},{...pinned,network:"host"},{...pinned,state:"running"},
    {...pinned,logDriver:"json-file"},{...pinned,ports:{"5432/tcp":[]}},
    {...pinned,mounts:[{...pinned.mounts[0],RW:true}]},{...pinned,mounts:[{...pinned.mounts[0],Source:"/etc/passwd"}]},
    {...pinned,mounts:[...pinned.mounts,{Type:"bind",Source:"/other",Destination:"/other",RW:false}]}])
    assert.throws(()=>verifyPg17BeforeStart(bad,opts));
});
test("ordinary local execution cannot enter the hosted runner or call Docker",async()=>{
  let calls=0;
  await assert.rejects(verifyHostedPg17ReadonlyFit({dir:"/tmp/not-allowed",call:async()=>{calls++;}}),/refused/);
  assert.equal(calls,0);
});

const container="c".repeat(64);

function fakeDiagnostic({own=container,inspect=container+" none none 0 running 0 false",plan={}}={}){
  const calls=[], ownerChecks=[];
  const report=diagnosePg17ReadinessFailure({
    created:container,
    owned:async(timeout)=>{ownerChecks.push(timeout);return own;},
    docker:async(args,timeout)=>{
      calls.push(args);
      assert.equal(timeout,1500);
      if(args[0]==="inspect"){
        assert.equal(args.at(-1),container);
        assert.doesNotMatch(args[2],/Config\.Env|\.State\.Error|\.Args|\.LogPath/u);
        return inspect;
      }
      assert.deepEqual(args.slice(0,4),["exec","--user","postgres",container]);
      const arg=args.at(-1);
      if(args[4]==="psql")return plan.database;
      if(args[4]==="/bin/sh"&&args.length===7)return plan.master;
      if(arg==="/proc/1/comm")return plan.pid;
      if(arg==="/var/run/postgresql")return plan.socket;
      assert.equal(arg,"127.0.0.1");
      if(plan.tcp instanceof Error)throw plan.tcp;
      return plan.tcp;
    },
  });
  return {report,calls,ownerChecks};
}

test("exited diagnostic shows only a bounded exit category and OOM, without any exec",async()=>{
  const item=fakeDiagnostic({inspect:container+" none none 0 exited 137 true"});
  assert.deepEqual(await item.report,{state:"exited",exit:"137",oom:"true",pid:"not_run",socket:"not_run",tcp:"not_run",master:"not_run",db:"not_run"});
  assert.deepEqual(item.ownerChecks,[1500]);
  assert.deepEqual(item.calls.map(x=>x[0]),["inspect"]);
});

test("wrapper diagnostic classifies probes separately and discards failures and untrusted text",async()=>{
  const item=fakeDiagnostic({plan:{pid:"bash",socket:"PRIVATE_OUTPUT",tcp:Error("PRIVATE_EXCEPTION")}});
  assert.deepEqual(await item.report,{state:"running",exit:"0",oom:"false",pid:"wrapper",socket:"unavailable",tcp:"unavailable",master:"not_run",db:"not_run"});
  assert.deepEqual(item.calls.slice(1).map(x=>x.at(-1)),["/proc/1/comm","/var/run/postgresql","127.0.0.1"]);
});

test("TCP-only readiness is distinct from Unix readiness, even with postgres as PID 1",async()=>{
  const item=fakeDiagnostic({plan:{pid:"postgres",socket:"no_response",tcp:"accepting",master:"not_run",db:"not_run"}});
  assert.deepEqual(await item.report,{state:"running",exit:"0",oom:"false",pid:"postgres",socket:"no_response",tcp:"accepting",master:"not_run",db:"not_run"});
});

test("foreign ownership, changed network or opened host port blocks before diagnostic exec",async()=>{
  for(const [caseInput,numCalls] of [[{own:"f".repeat(64)},0],
    [{inspect:"f".repeat(64)+" none none 0 running 0 false"},1],
    [{inspect:container+" host none 0 running 0 false"},1],
    [{inspect:container+" none none 1 running 0 false"},1],
    [{inspect:container+" none json-file 0 running 0 false"},1]]){
    const item=fakeDiagnostic(caseInput);
    assert.deepEqual(await item.report,{state:"blocked",exit:"unreadable",oom:"unreadable",pid:"not_run",socket:"not_run",tcp:"not_run",master:"not_run",db:"not_run"});
    assert.equal(item.calls.length,numCalls);
  }
});

test("unknown inspection fields are never passed through; conventional unlisted exit collapses to other",async()=>{
  const item=fakeDiagnostic({inspect:container+" none none 0 PRIVATE_STATUS 43 PRIVATE_OOM"});
  assert.deepEqual(await item.report,{state:"unreadable",exit:"other",oom:"unreadable",pid:"not_run",socket:"not_run",tcp:"not_run",master:"not_run",db:"not_run"});
  assert.equal(item.calls.length,1);
});

test("accepting sockets measure exact final identity; SQL only follows a matched PID1 executable",async()=>{
  const init=fakeDiagnostic({plan:{pid:"sh",socket:"accepting",tcp:"accepting",master:"not_pid1"}});
  assert.deepEqual(await init.report,{state:"running",exit:"0",oom:"false",pid:"wrapper",socket:"accepting",tcp:"accepting",master:"not_pid1",db:"not_run"});
  assert.equal(init.calls.some(x=>x[4]==="psql"),false);
  const final=fakeDiagnostic({plan:{pid:".postgres-wrapp",socket:"accepting",tcp:"accepting",master:"final_wrapped",database:"match"}});
  assert.deepEqual(await final.report,{state:"running",exit:"0",oom:"false",pid:"other",socket:"accepting",tcp:"accepting",master:"final_wrapped",db:"match"});
  assert.equal(final.calls.filter(x=>x[4]==="psql").length,1);
});

test("final identity and SQL map arbitrary output to fixed labels and use only the synthetic socket",async()=>{
  assert.deepEqual(await probePg17FinalMarker(async()=>"/untrusted/path SECRET"),{master:"unavailable",db:"not_run"});
  const calls=[];
  const result=await probePg17FinalMarker(async(args)=>{calls.push(args);return calls.length===1?"final_direct":"SECRET";});
  assert.deepEqual(result,{master:"final_direct",db:"unavailable"});
  assert.match(calls[0][2],/postmaster\.pid/u);
  assert.match(calls[0][2],/readlink -f \/proc\/1\/exe/u);
  assert.deepEqual(calls[1].slice(0,-1),["psql","-XAtqw","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-p","5432","-U","postgres","-d","postgres","-c"]);
  assert.match(calls[1].at(-1),/^begin read only;/u);
  assert.match(calls[1].at(-1),/not rolsuper/u);
  assert.match(calls[1].at(-1),/not pg_is_in_recovery/u);
});

test("literal postgres retains the existing PID1 + Unix path without invoking wrapped checks",async()=>{
  const trace=[];
  const check=fail=>checkPg17FitReadiness({
    exec:async(args)=>{
      trace.push(args);
      if(args[0]==="cat")return "postgres";
      if(fail)throw Error("Unix socket not accepting");
    },
    diagnose:async()=>assert.fail("literal process must not invoke wrapped diagnostic"),
  });
  assert.equal(await check(false),true);
  assert.deepEqual(trace,[["cat","/proc/1/comm"],["pg_isready","-q","-h","/var/run/postgresql","-U","postgres","-d","postgres"]]);
  await assert.rejects(check(true),/Unix socket not accepting/u);
});

test("verified wrapped readiness requires owned final PID1, both probes, and initialized SQL match",async()=>{
  const check=({inspect,own,master,socket="accepting",tcp="accepting",database="match"})=>{
    const item=fakeDiagnostic({inspect,own,plan:{pid:".postgres-wrapp",socket,tcp,master,database}});
    return checkPg17FitReadiness({exec:async()=>".postgres-wrapp",diagnose:()=>item.report});
  };
  assert.equal(await check({master:"final_wrapped"}),true);
  for(const sample of [
    {master:"unexpected_exe"}, {master:"final_direct"}, {master:"not_pid1"},
    {master:"invalid_pidfile"}, {master:"final_wrapped",tcp:"no_response"},
    {master:"final_wrapped",socket:"rejecting"}, {master:"final_wrapped",database:"mismatch"},
    {master:"final_wrapped",database:"unavailable"}, {master:"final_wrapped",own:"f".repeat(64)},
    {master:"final_wrapped",inspect:container+" host none 0 running 0 false"},
  ])assert.equal(await check(sample),false);
});

test("synthetic children receive only the exact verified anchor before cleanup",async()=>{
  const {handOffPrivatePg17}=await import("./hosted-pg17-readonly-fit.mjs");
  const trace=[], exec=async()=>{};
  const syntheticPassword="c".repeat(32);
  await handOffPrivatePg17({created:container,owned:async()=>{trace.push("own");return container;},
    docker:async(args,ms)=>{trace.push("inspect");assert.equal(args[0],"inspect");assert.equal(args.at(-1),container);
      assert.equal(ms,5000);assert.doesNotMatch(args[2],/\.Env|LogPath/u);return container+" none none 0 running";},
    exec,syntheticPassword,onReady:async(ctx)=>{trace.push("callback");assert.ok(Object.isFrozen(ctx));
      assert.deepEqual(ctx,{created:container,exec,syntheticPassword});}});
  assert.deepEqual(trace,["own","inspect","own","callback"]);
});

test("foreign or changed anchors, open ports and host bridges block children",async()=>{
  const {handOffPrivatePg17}=await import("./hosted-pg17-readonly-fit.mjs");
  let callbacks=0;
  for(const [firstOwner,secondOwner,reported] of [
    ["b".repeat(64),container,container+" none none 0 running"],
    [container,"b".repeat(64),container+" none none 0 running"],
    [container,container,container+" host none 0 running"],
    [container,container,container+" none none 1 running"],
    [container,container,container+" none json-file 0 running"],
    [container,container,container+" none none 0 exited"],
  ]) {
    let checks=0;
    await assert.rejects(handOffPrivatePg17({created:container,owned:async()=>checks++?secondOwner:firstOwner,
      docker:async()=>reported,exec:async()=>{},syntheticPassword:"0".repeat(32),onReady:async()=>{callbacks++;}}),/refused/);
  }
  assert.equal(callbacks,0);
});

test("child failure never propagates sensitive exception text",async()=>{
  const {handOffPrivatePg17}=await import("./hosted-pg17-readonly-fit.mjs");
  await assert.rejects(handOffPrivatePg17({created:container,owned:async()=>container,
    docker:async()=>container+" none none 0 running",exec:async()=>{},
    syntheticPassword:"z".repeat(32),onReady:async()=>{throw Error("exclude this");}}),
    {message:"Private PG17 integration check failed"});
});
