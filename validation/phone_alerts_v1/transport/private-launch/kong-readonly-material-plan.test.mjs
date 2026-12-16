import assert from "node:assert/strict";
import { constants as F } from "node:fs";
import { test } from "node:test";
import { kongImageMetaFailures,kongMaterialMountPlan,stageKongReadonlyMaterial,verifyCreatedKongReadonly } from "./kong-readonly-material-plan.mjs";

const dir="/home/runner/work/_temp/depotflow-launch-proof-A1b2C3d4", uid=1001, created="c".repeat(64);
const env={GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",DEPOTFLOW_SETUP_STACK_SMOKE:"DISPOSABLE_HOSTED_RUNNER_ONLY"};
const image={Id:"sha256:"+"a".repeat(64),Os:"linux",Architecture:"amd64",Config:{User:"kong"},
  RepoTags:["public.ecr.aws/supabase/kong:2.8.1"],
  RepoDigests:["public.ecr.aws/supabase/kong@sha256:1b53405d8680a09d6f44494b7990bf7da2ea43f84a258c59717d4539abf09f6d"]};
const plan=kongMaterialMountPlan({dir,image,nonce:"d".repeat(16)});
const observed={Id:created,Image:image.Id,Config:{Labels:{"org.depotflow.kong-material":plan.scope}},State:{Status:"created"},
  HostConfig:{NetworkMode:"none",LogConfig:{Type:"none"},PortBindings:{},Privileged:false},Mounts:plan.mounts};
test("exact Kong digest, nonroot user and fixed mount set only",()=>{
  assert.equal(plan.pull,"never");
  assert.deepEqual(plan.mounts.map(m=>[m.Destination,m.RW]),[
    ["/home/kong/kong.yml",false],["/home/kong/localhost.crt",false],["/home/kong/localhost.key",false]]);
  for(const bad of [{...image,Config:{User:"root"}},{...image,RepoDigests:[]},{...image,Architecture:"arm64"}])
    assert.throws(()=>kongMaterialMountPlan({dir,image:bad,nonce:"d".repeat(16)}),/KONG_MATERIAL_image/u);
});
test("actual created Kong must have exact image, ID, policy, bind paths and no ports before later start",()=>{
  verifyCreatedKongReadonly(plan,{created,observed});
  for(const bad of [{...observed,Id:"b".repeat(64)},{...observed,Image:"sha256:"+"b".repeat(64)},
    {...observed,State:{Status:"running"}},{...observed,Config:{Labels:{}}},{...observed,Mounts:[...plan.mounts,plan.mounts[0]]},
    {...observed,HostConfig:{...observed.HostConfig,PortBindings:{"8000/tcp":[]}}},
    {...observed,HostConfig:{...observed.HostConfig,NetworkMode:"bridge"}},
    {...observed,HostConfig:{...observed.HostConfig,Devices:[{}]}},
    {...observed,Mounts:[{...plan.mounts[0],RW:true},...plan.mounts.slice(1)]},
    {...observed,Mounts:[{...plan.mounts[0],Source:"/foreign"},...plan.mounts.slice(1)]}])
    assert.throws(()=>verifyCreatedKongReadonly(plan,{created,observed:bad}),/KONG_MATERIAL_inspection/u);
});
test("missing trusted runner or exact canonical source refuses before staging or requesting TLS",async()=>{
  const bad=new Proxy({}, {get(){assert.fail("unexpected filesystem access");}});
  const issue=()=>assert.fail("unexpected certificate operation");
  await assert.rejects(stageKongReadonlyMaterial({dir,image,source:Buffer.alloc(8),sys:bad,uid,issue,env:{}}),/KONG_MATERIAL_scope/u);
  await assert.rejects(stageKongReadonlyMaterial({dir,image,source:Buffer.alloc(8),sys:bad,uid,issue,env}),/KONG_MATERIAL_source/u);
});

const stubs=(bad={})=>{
  let inode=1;
  const entries=new Map(), handles=new Map(), trace=[];
  const make=(isDirectory,mode,data=Buffer.alloc(0))=>({isDirectory,mode,data,ino:inode++,uid,dev:1});
  const state=x=>({mode:x.mode,ino:x.ino,dev:x.dev,uid:x.uid,nlink:1,size:x.data.length,
    isDirectory:()=>x.isDirectory,isFile:()=>!x.isDirectory});
  const parent=make(true,0o700);if(bad.foreignOwner)parent.uid=uid+1;entries.set(dir,parent);
  const sys={
    realpath:async path=>path,
    lstat:async path=>state(entries.get(path)),
    mkdir:async(path,{mode})=>{assert.equal(entries.has(path),false);entries.set(path,make(true,mode));},
    rmdir:async path=>{assert.ok([...entries.keys()].every(k=>!k.startsWith(path+"/")));entries.delete(path);},
    unlink:async path=>{trace.push(["unlink",path]);entries.delete(path);},
    open:async(path,flags,mode)=>{
      assert.equal(flags,F.O_NOFOLLOW|F.O_CREAT|F.O_EXCL|F.O_RDWR);assert.equal(mode,0o600);
      assert.equal(entries.has(path),false);
      const x=make(false,mode);entries.set(path,x);handles.set(x.ino,x);
      return {fd:x.ino,stat:async()=>state(x),close:async()=>handles.delete(x.ino),
        chmod:async n=>{x.mode=n;},writeFile:async b=>{x.data=Buffer.from(b);},
        read:async b=>{trace.push(["read",path]);x.data.copy(b);
          if(bad.corrupt)b[0]^=1;return {bytesRead:x.data.length};}};
    },
  };
  const issue=async({keyFd,certFd,config})=>{
    trace.push(["issue",config]);assert.equal(entries.get(config).mode,0o600);
    assert.equal(handles.get(keyFd).mode,0o600);assert.equal(handles.get(certFd).mode,0o600);
    handles.get(certFd).data=Buffer.alloc(180);
    handles.get(keyFd).data=Buffer.alloc(bad.shortKey?3:180);
  };
  return {sys,issue,entries,handles,trace};
};

// Explicitly invoked by a reviewer only after the pinned public template bytes
// are available offline. Tests never fetch artifacts or touch an actual runner.
export async function provePinnedKongMaterialWithMocks(source){
  const n=stubs();
  const r=await stageKongReadonlyMaterial({dir,image,source,env,uid,sys:n.sys,issue:n.issue});
  for(const m of r.plan.mounts)assert.equal(n.entries.get(m.Source).mode,0o644);
  assert.deepEqual(n.trace.filter(([op])=>op==="read").map(([,p])=>p),[r.plan.mounts[0].Source]);
  assert.equal(n.trace.filter(([op])=>op==="issue").length,1);
  await r.close();
  assert.deepEqual([...n.entries.keys()],[dir]);assert.equal(n.handles.size,0);
  const outside=stubs({foreignOwner:true});
  await assert.rejects(stageKongReadonlyMaterial({dir,image,source,env,uid,sys:outside.sys,issue:outside.issue}),/KONG_MATERIAL_scope/u);
  assert.deepEqual([...outside.entries.keys()],[dir]);assert.equal(outside.trace.length,0);
  for(const bad of [{corrupt:true},{shortKey:true}]){
    const a=stubs(bad);
    await assert.rejects(stageKongReadonlyMaterial({dir,image,source,env,uid,sys:a.sys,issue:a.issue}),/KONG_MATERIAL_staging/u);
    assert.deepEqual([...a.entries.keys()],[dir]);assert.equal(a.handles.size,0);
  }
}

test("digest-only image does not require a convenience tag but refuses a conflicting or malformed tag state",()=>{
  for(const RepoTags of [undefined,null,[],[image.RepoTags[0]]]){
    assert.deepEqual(kongImageMetaFailures({...image,RepoTags}),[]);
    assert.equal(kongMaterialMountPlan({dir,image:{...image,RepoTags},nonce:"d".repeat(16)}).image,image.Id);
  }
  for(const RepoTags of [["foreign:tag"],[image.RepoTags[0],"foreign:tag"],"private-canary"]){
    assert.deepEqual(kongImageMetaFailures({...image,RepoTags}),["tag"]);
    assert.throws(()=>kongMaterialMountPlan({dir,image:{...image,RepoTags},nonce:"d".repeat(16)}),/^Error: KONG_MATERIAL_image$/u);
  }
});
test("all failed metadata dimensions are fixed even with arbitrary observed values",()=>{
  assert.deepEqual(kongImageMetaFailures({Id:[image.Id],RepoTags:["canary"],RepoDigests:[image.RepoTags[0]],
    Os:"foreign",Architecture:"foreign",Config:{User:"root"}}),["id","digest","os","arch","user","tag"]);
});

test("optional synthetic children change just Auth and REST root upstreams",async()=>{
  const {renderCanonicalSyntheticKong}=await import("./kong-readonly-material-plan.mjs");
  const source=await (await import("node:fs/promises")).readFile(new URL("./kong-upstream-v21190.fixture.txt",import.meta.url));
  const plain=renderCanonicalSyntheticKong(source).toString("utf8");
  const paired=renderCanonicalSyntheticKong(source,{syntheticChildren:true}).toString("utf8");
  assert.match(plain,/^    url: http:\/\/fixture-gotrue:9999\/$/mu);
  assert.match(plain,/^    url: http:\/\/fixture-rest:3000\/$/mu);
  assert.deepEqual(paired.split("\n").filter(line=>line.includes("127.0.0.1")),[
    "    url: http://127.0.0.1:9999/",
    "    url: http://127.0.0.1:3000/",
  ]);
  assert.match(paired,/^    url: http:\/\/fixture-rest:3001\/$/mu);
  assert.match(paired,/^    url: http:\/\/fixture-rest:3000\/rpc\/graphql$/mu);
  assert.match(paired,/^    url: http:\/\/fixture-gotrue:9999\/verify$/mu);
  assert.throws(()=>renderCanonicalSyntheticKong(source,{syntheticChildren:"true"}),/scope/u);
});
