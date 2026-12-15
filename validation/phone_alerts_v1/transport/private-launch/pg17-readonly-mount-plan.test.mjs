import assert from "node:assert/strict";
import { constants as FS } from "node:fs";
import { test } from "node:test";
import { preparePg17ReadonlyPlan } from "./pg17-readonly-mount-plan.mjs";

const uid=1000, work="/tmp/depotflow-phone-operator-AA001b/supabase-stage";
const Id="sha256:"+"a".repeat(64), img={Id,Os:"linux",Architecture:"amd64",
  Config:{Env:["POSTGRES_DB=postgres","POSTGRES_USER=supabase_admin"]},
  RepoTags:["public.ecr.aws/supabase/postgres:17.11.0.002"],
  RepoDigests:["public.ecr.aws/supabase/postgres@sha256:0450166354dc9c1d25f0322ac8b580774d4fb0184d2b087f6e4fe9499c66cf53"]};
const src=work+"/pg17-sodium-fixture.key";
function stub(o={}){
  const trace=[];
  let mode=0o600,bytes=0,parents=0;
  const dir=(i)=>({uid:o.uid??uid,mode:o.parentMode??0o700,ino:o.replaceParent&&i>1?12:11,dev:1,isDirectory:()=>true});
  const stat=(swap=false)=>({uid,mode,ino:swap?19:17,dev:1,size:bytes,nlink:o.links??1,isFile:()=>true});
  return {trace,
    async realpath(x){return o.redirect&&x===work?"/tmp/foreign":x;},
    async lstat(x){return x===work?dir(++parents):stat(o.swap);},
    async open(x,flags,creation){
      trace.push(["open",x,flags,creation]);
      if(o.occupied)throw Error("already occupied");
      return {
        async writeFile(b){bytes=b.length;trace.push(["write",bytes]);},
        async chmod(n){mode=n;trace.push(["chmod",n]);},
        async stat(){return stat();},async close(){trace.push(["close"]);},
      };
    },
  };
}
const plan=(io,image=img,path=work)=>preparePg17ReadonlyPlan({work:path,image,sys:io,uid});
test("stages only the synthetic key; plans the immutable cached image, read-only bind, and no network",async()=>{
  const io=stub(), out=await plan(io);
  assert.deepEqual(io.trace,[["open",src,FS.O_NOFOLLOW|FS.O_CREAT|FS.O_EXCL|FS.O_WRONLY,0o600],
    ["write",64],["chmod",0o644],["close"]]);
  assert.deepEqual(out.args,["create","--pull","never","--network","none",
    "--name","depotflow-pg17-ro-mount-proof","--label","org.depotflow.scope=private-phone-pg17-ro-fixture",
    "--mount","type=bind,src="+src+",dst=/etc/postgresql-custom/pgsodium_root.key,readonly",Id]);
  assert.match(out.expectedKeySha256,/^[0-9a-f]{64}$/);
});
test("missing, changed, or non-amd64 image stops before filesystem writes",async()=>{
  for(const image of [null,{...img,RepoDigests:[]},{...img,Architecture:"arm64"},{...img,Id:"postgres:latest"}]){
    const io=stub();await assert.rejects(plan(io,image));assert.equal(io.trace.length,0);
  }
});
test("outside, public, wrong-owner, or symlinked staging roots are refused",async()=>{
  for(const [path,options] of [["/etc",{}],[work,{parentMode:0o755}],[work,{uid:500}],[work,{redirect:true}]]){
    const io=stub(options);await assert.rejects(plan(io,img,path));assert.equal(io.trace.length,0);
  }
});
test("never replaces an occupied file; rejects substituted inode, hard links, and replaced parent",async()=>{
  for(const options of [{occupied:true},{swap:true},{links:2},{replaceParent:true}]){
    const io=stub(options);await assert.rejects(plan(io));assert.equal(io.trace[0][0],"open");
    if(!options.occupied)assert.equal(io.trace.at(-1)[0],"close");
  }
});

test("refuses a missing, wrong, or ambiguous image bootstrap role before writing",async()=>{
  for(const Config of [undefined,{Env:[]},{Env:["POSTGRES_USER=postgres"]},
    {Env:["POSTGRES_USER=supabase_admin","POSTGRES_USER=postgres"]},
    {Env:["POSTGRES_USER","POSTGRES_USER=supabase_admin"]}]){
    const io=stub();await assert.rejects(plan(io,{...img,Config}));assert.equal(io.trace.length,0);
  }
});
