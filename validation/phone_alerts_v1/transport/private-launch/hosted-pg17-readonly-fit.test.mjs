import assert from "node:assert/strict";
import { test } from "node:test";
import { isolatedPg17Args,verifyPg17BeforeStart,verifyHostedPg17ReadonlyFit } from "./hosted-pg17-readonly-fit.mjs";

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
