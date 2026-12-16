import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedImages } from "./cached-supabase-engine.mjs";
import { kongMaterialMountPlan } from "./kong-readonly-material-plan.mjs";
import { proveHostedKongReadonlyFit } from "./hosted-kong-material-fit.mjs";

const dir="/home/runner/work/_temp/depotflow-launch-proof-A1b2C3d4";
const env={GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",GITHUB_EVENT_NAME:"pull_request",
  GITHUB_REPOSITORY:"NicoCipher/DepotFlow",GITHUB_REF:"refs/pull/451/merge",
  GITHUB_HEAD_REF:"review/private-phone-operator-enrollment-runtime-20261215",
  DEPOTFLOW_SETUP_STACK_SMOKE:"DISPOSABLE_HOSTED_RUNNER_ONLY",DEPOTFLOW_KONG_DRAFT_EVENT:"true"};
const pin=cachedImages.find(p=>p.tag==="public.ecr.aws/supabase/kong:2.8.1");
const image={Id:"sha256:"+"a".repeat(64),Os:"linux",Architecture:"amd64",Config:{User:"kong"},
  RepoTags:[pin.tag],RepoDigests:[pin.ref]};
const id="c".repeat(64),plan=kongMaterialMountPlan({dir,image,nonce:"c".repeat(16)});
const label="org.depotflow.kong-material";
const observed={Id:id,Image:image.Id,Config:{Labels:{[label]:plan.scope}},Path:"/bin/false",State:{Status:"created"},
  HostConfig:{NetworkMode:"none",LogConfig:{Type:"none"},PortBindings:{},Privileged:false},Mounts:plan.mounts};

function fake({missing=false,mutant=false,brokenCreate=false,pullFailure=false,stillMissing=false,inspectError,wrongImage=false,imageOverride={},parse=false,parseExit=0,gateway=false,unsafeListen=false,gatewayMarker="gateway_https_success"}={}){
  let container=false, materials=false, sourceReads=0, warmed=false;
  const trace=[];
  const loadSource=async()=>{sourceReads++;return Buffer.from("offline fixture source marker");};
  const stage=async x=>{
    assert.equal(x.dir,dir);assert.deepEqual(x.image,{...image,...imageOverride});assert.equal(sourceReads,1);materials=true;
    return {plan,close:async()=>{materials=false;trace.push(["close"]);}};
  };
  const docker=async(args,timeout)=>{
    assert.ok(timeout>0&&timeout<=100_000);trace.push(args);
    const [op,sub]=args;
    if(op==="image"){
      if(sub==="pull"){
        assert.equal(timeout,100_000);
        assert.deepEqual(args,["image","pull","--platform","linux/amd64",pin.ref]);
        if(pullFailure)throw Object.assign(Error("secret-canary"),{killed:true,stderr:"secret-canary"});
        warmed=true;return "";
      }
      assert.deepEqual(args,["image","inspect","--format","{{json .}}",pin.ref]);
      if(inspectError)throw Object.assign(Error("secret-canary"),{stderr:inspectError});
      if(missing&&(!warmed||stillMissing))
        throw Object.assign(Error("secret-canary"),{stderr:"Error response from daemon: No such image: "+pin.ref});
      return JSON.stringify(wrongImage?{...image,Config:{User:"root"}}:{...image,...imageOverride});
    }
    if(op==="ps")return container?id:"";
    if(op==="create"){
      assert.ok(materials);container=true;
      if(brokenCreate)throw Error("create did not return ID");
      return id;
    }
    if(op==="start"){
      assert.ok(parse||gateway);
      assert.deepEqual(args,["start","--attach",id]);
      return gateway ? gatewayMarker : "parse successful";
    }
    if(op==="inspect"){
      if(args[2]==="{{.Name}}")return "/"+plan.scope;
      if(args[2]==="{{json .State}}")return JSON.stringify({Status:"exited",ExitCode:parseExit});
      if(mutant)return JSON.stringify({...observed,Mounts:observed.Mounts.map(m=>({...m,RW:true}))});
      if(!parse&&!gateway)return JSON.stringify(observed);
      const create=trace.find(x=>x[0]==="create");
      const flags={};for(const f of ["--tmpfs","--entrypoint"])flags[f]=create[create.indexOf(f)+1];
      const actualEnv=create.flatMap((x,i)=>x==="--env"?[create[i+1]]:[])
        .map(pair=>unsafeListen&&pair.startsWith("KONG_PROXY_LISTEN=")?"KONG_PROXY_LISTEN=0.0.0.0:8443 ssl":pair);
      return JSON.stringify({...observed,Path:flags["--entrypoint"],Args:create.slice(-2),
        Config:{...observed.Config,User:"kong",Env:actualEnv},
        HostConfig:{...observed.HostConfig,ReadonlyRootfs:create.includes("--read-only"),Memory:134217728,PidsLimit:32,
          CapDrop:["ALL"],SecurityOpt:["no-new-privileges=true"],Tmpfs:{"/tmp":flags["--tmpfs"].slice(5)}}});
    }
    if(op==="rm"){assert.deepEqual(args,["rm","--force","--volumes",id]);container=false;return "";}
    assert.fail("unexpected native operation");
  };
  return {trace,run:(context=env,reviewedSinglePrewarm=false)=>proveHostedKongReadonlyFit({dir,env:context,docker,loadSource,stage,reviewedSinglePrewarm,parseOnly:parse,gatewayOnly:gateway}),
    state:()=>({container,materials,sourceReads})};
}

test("exact cache-only path creates an inert stopped Kong with three read-only mounts, checks and removes it",async()=>{
  const a=fake();await a.run();
  assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
  assert.deepEqual(a.trace.map(x=>x[0]),["image","ps","create","ps","inspect","ps","inspect","rm","ps","close"]);
  const args=a.trace[2];
  assert.deepEqual(args.slice(0,7),["create","--pull","never","--network","none","--log-driver","none"]);
  for(const flag of ["--publish","-p","--privileged","--network-alias","--volume"])assert.ok(!args.includes(flag));
  assert.equal(args.at(-1),image.Id);
  assert.equal(args[args.indexOf("--entrypoint")+1],"/bin/false");
  for(const m of plan.mounts)assert.ok(args.includes("type=bind,src="+m.Source+",dst="+m.Destination+",readonly"));
});

test("cache miss and unrelated PR fail before template read, staging, or any create/pull",async()=>{
  const a=fake({missing:true});await assert.rejects(a.run(),/^Error: KONG_FIT image=kong stage=inspect reason=absent$/u);
  assert.deepEqual(a.trace.map(x=>x[0]),["image"]);assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:0});
  const b=fake();await assert.rejects(b.run({...env,GITHUB_REF:"refs/pull/1/merge"}),/stage=scope/u);assert.equal(b.trace.length,0);
});

test("writable mount or failed create response still removes exact owned disposable container and material",async()=>{
  for(const [opts,reason] of [[{mutant:true},/stage=inspection/u],[{brokenCreate:true},/stage=create/u]]){
    const a=fake(opts);await assert.rejects(a.run(),reason);
    assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
    assert.equal(a.trace.filter(x=>x[0]==="rm").length,1);
  }
});

test("reviewed prewarm is only one pinned image after exact cache absence, then inspect again",async()=>{
  const a=fake({missing:true});await a.run(env,true);
  assert.deepEqual(a.trace.filter(x=>x[0]==="image").map(x=>x[1]),["inspect","pull","inspect"]);
  assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
  const hit=fake();await hit.run(env,true);
  assert.deepEqual(hit.trace.filter(x=>x[0]==="image").map(x=>x[1]),["inspect"]);
});
test("reviewed mode does not pull on unknown inspect or wrong draft, retry after a failed pull, or accept a miss after pull",async()=>{
  for(const message of ["permission denied: secret-canary","No such image: other-image","No such image: "+pin.ref+" secret-canary"]){
    const a=fake({inspectError:message});
    await assert.rejects(a.run(env,true),/^Error: KONG_FIT image=kong stage=inspect reason=other$/u);
    assert.deepEqual(a.trace.map(x=>x[1]),["inspect"]);assert.equal(a.state().sourceReads,0);
  }
  for(const [setup,expected,stages] of [
    [{missing:true,pullFailure:true},/stage=pull reason=timeout/u,["inspect","pull"]],
    [{missing:true,stillMissing:true},/stage=inspect reason=absent/u,["inspect","pull","inspect"]],
  ]){
    const a=fake(setup);await assert.rejects(a.run(env,true),expected);
    assert.deepEqual(a.trace.map(x=>x[1]),stages);assert.equal(a.state().sourceReads,0);
  }
  const a=fake({missing:true});await assert.rejects(a.run({...env,DEPOTFLOW_KONG_DRAFT_EVENT:"false"},true),/stage=scope/u);
  assert.equal(a.trace.length,0);
});

test("digest pull does not admit wrong inspected local role or material",async()=>{
  const a=fake({missing:true,wrongImage:true});
  await assert.rejects(a.run(env,true),/stage=material reason=image rejected=user$/u);
  assert.deepEqual(a.trace.map(x=>x[1]),["inspect","pull","inspect"]);
  assert.equal(a.state().sourceReads,0);
});

test("digest-only image is created by verified immutable ID with no tag call, or rejects fixed bad dimensions",async()=>{
  const a=fake({missing:true,imageOverride:{RepoTags:[]}});
  await a.run(env,true);
  assert.deepEqual(a.trace.filter(x=>x[0]==="image").map(x=>x[1]),["inspect","pull","inspect"]);
  assert.equal(a.trace.find(x=>x[0]==="create").at(-1),image.Id);
  assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
  const b=fake({imageOverride:{RepoDigests:["foreign-canary"],Architecture:"arm64",RepoTags:["foreign-canary"]}});
  await assert.rejects(b.run(),/^Error: KONG_FIT image=kong stage=material reason=image rejected=digest,arch,tag$/u);
  assert.deepEqual(b.trace.map(x=>x[1]),["inspect"]);assert.equal(b.state().sourceReads,0);
});

const parseEnv={...env,DEPOTFLOW_KONG_PARSE_ONLY:"REVIEWED_OFFLINE_PARSE_ONLY"};

test("offline parser starts once only after inspected immutable isolated create",async()=>{
  const a=fake({parse:true});await a.run(parseEnv);
  assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
  assert.equal(a.trace.filter(x=>x[0]==="start").length,1);
  const create=a.trace.find(x=>x[0]==="create");
  assert.ok(create.includes("--read-only")&&create.includes("KONG_DATABASE=off"));
  assert.ok(create.at(-1).includes("kong config parse")&&!create.at(-1).includes("kong start"));
});

test("offline parser fails closed on missing scope, bad mount or nonzero exit",async()=>{
  for(const [opts,context,reason,starts] of [
    [{parse:true},env,/stage=scope/u,0],
    [{parse:true,mutant:true},parseEnv,/stage=inspection/u,0],
    [{parse:true,parseExit:1},parseEnv,/stage=parse/u,1],
  ]){
    const a=fake(opts);
    await assert.rejects(a.run(context),reason);
    assert.equal(a.trace.filter(x=>x[0]==="start").length,starts);
    assert.equal(a.state().container,false);
    assert.equal(a.state().materials,false);
  }
});

const gatewayEnv={...env,DEPOTFLOW_KONG_LOOPBACK_HTTPS:"REVIEWED_CONTAINER_LOOPBACK_HTTPS"};

test("one HTTPS gateway proof stays on loopback, authenticates its ephemeral TLS certificate, and cleans up",async()=>{
  const a=fake({gateway:true});await a.run(gatewayEnv);
  assert.deepEqual(a.state(),{container:false,materials:false,sourceReads:1});
  const argv=a.trace.find(x=>x[0]==="create");
  assert.equal(a.trace.filter(x=>x[0]==="start").length,1);
  assert.ok(argv.includes("KONG_PROXY_LISTEN=127.0.0.1:8443 ssl"));
  assert.ok(argv.includes("KONG_ADMIN_LISTEN=off")&&argv.includes("KONG_DATABASE=off"));
  assert.ok(argv.at(-1).includes('tls:sslhandshake(nil, "depotflow-kong-material.invalid", true)'));
  assert.ok(!argv.includes("--publish"));
});

test("gateway proof refuses dual mode, a non-loopback setting, or forged success",async()=>{
  for(const [opts,ctx,reason,starts] of [
    [{gateway:true,parse:true},gatewayEnv,/stage=scope/u,0],
    [{gateway:true,unsafeListen:true},gatewayEnv,/stage=inspection/u,0],
    [{gateway:true,gatewayMarker:"prefix gateway_https_success"},gatewayEnv,/stage=gateway/u,1],
  ]){
    const a=fake(opts);await assert.rejects(a.run(ctx),reason);
    assert.equal(a.trace.filter(x=>x[0]==="start").length,starts);
    assert.equal(a.state().container,false);
    assert.equal(a.state().materials,false);
  }
});
