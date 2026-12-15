import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosePg17ReadinessFailure,isolatedPg17Args,verifyPg17BeforeStart,verifyHostedPg17ReadonlyFit } from "./hosted-pg17-readonly-fit.mjs";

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
  assert.deepEqual(await item.report,{state:"exited",exit:"137",oom:"true",pid:"not_run",socket:"not_run",tcp:"not_run"});
  assert.deepEqual(item.ownerChecks,[1500]);
  assert.deepEqual(item.calls.map(x=>x[0]),["inspect"]);
});

test("wrapper diagnostic classifies probes separately and discards failures and untrusted text",async()=>{
  const item=fakeDiagnostic({plan:{pid:"bash",socket:"PRIVATE_OUTPUT",tcp:Error("PRIVATE_EXCEPTION")}});
  assert.deepEqual(await item.report,{state:"running",exit:"0",oom:"false",pid:"wrapper",socket:"unavailable",tcp:"unavailable"});
  assert.deepEqual(item.calls.slice(1).map(x=>x.at(-1)),["/proc/1/comm","/var/run/postgresql","127.0.0.1"]);
});

test("TCP-only readiness is distinct from Unix readiness, even with postgres as PID 1",async()=>{
  const item=fakeDiagnostic({plan:{pid:"postgres",socket:"no_response",tcp:"accepting"}});
  assert.deepEqual(await item.report,{state:"running",exit:"0",oom:"false",pid:"postgres",socket:"no_response",tcp:"accepting"});
});

test("foreign ownership, changed network or opened host port blocks before diagnostic exec",async()=>{
  for(const [caseInput,numCalls] of [[{own:"f".repeat(64)},0],
    [{inspect:"f".repeat(64)+" none none 0 running 0 false"},1],
    [{inspect:container+" host none 0 running 0 false"},1],
    [{inspect:container+" none none 1 running 0 false"},1],
    [{inspect:container+" none json-file 0 running 0 false"},1]]){
    const item=fakeDiagnostic(caseInput);
    assert.deepEqual(await item.report,{state:"blocked",exit:"unreadable",oom:"unreadable",pid:"not_run",socket:"not_run",tcp:"not_run"});
    assert.equal(item.calls.length,numCalls);
  }
});

test("unknown inspection fields are never passed through; conventional unlisted exit collapses to other",async()=>{
  const item=fakeDiagnostic({inspect:container+" none none 0 PRIVATE_STATUS 43 PRIVATE_OOM"});
  assert.deepEqual(await item.report,{state:"unreadable",exit:"other",oom:"unreadable",pid:"not_run",socket:"not_run",tcp:"not_run"});
  assert.equal(item.calls.length,1);
});
