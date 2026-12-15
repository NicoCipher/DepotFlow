import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const entry=fileURLToPath(new URL("./codespace-setup-entry.mjs",import.meta.url));
const fieldCanary="not-an-approved-fixture-secret";
const name="depotflow-diagnostic-fixture";
const origin="https://"+name+"-3167.app.github.dev";
const actor="a7310000-0000-4000-8000-000000000003";
const hosted=process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted";
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";

function fixture(t,{visibility="private",badKey=false}={}){
  const root=mkdtempSync(join(tmpdir(),"depotflow-entry-fault-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const bin=join(root,"bin");
  mkdirSync(bin);
  const executable=(program,src)=>writeFileSync(join(bin,program),"#!/bin/bash\nset -eu\n"+src+"\n",{mode:0o700});
  const scope=join(root,"scope.json"), status=join(root,"local-status.env"), login=join(root,"login.json");
  const signupRestored=join(root,"signup-restored"), selectionRestored=join(root,"selection-restored");
  writeFileSync(scope,JSON.stringify({pin:{kind:"setup-only",name,sha:"a".repeat(40),until:Date.now()+150_000}}),{mode:0o600});
  writeFileSync(status,[
    'API_URL="http://127.0.0.1:54321"','DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"',
    'PUBLISHABLE_KEY="'+(badKey?fieldCanary:"sb_publishable_thisisafixturekey")+'"',
    'SECRET_KEY="sb_secret_thisisafixturekey"',
  ].join("\n"),{mode:0o600});
  executable("gh",[
    '[[ "$*" == "codespace ports --codespace '+name+' --json browseUrl,sourcePort,visibility" ]]',
    "printf '%s\\n' "+quote(JSON.stringify([{sourcePort:3167,visibility,browseUrl:origin}])),
  ].join("\n"));
  const mustAlreadyBeClosed=[
    'const conn=require("node:net").connect(3167,"127.0.0.1");',
    'conn.on("connect",()=>process.exit(2));',
    'conn.on("error",e=>{if(e.code!=="ECONNREFUSED")process.exit(3);',
    'require("node:fs").writeFileSync(process.argv[1],"closed\\n");});',
    'setTimeout(()=>process.exit(4),1500).unref();',
  ].join("");
  executable("psql",[
    'case "${!#}" in',
    '"select enabled from private.business_auth_signup_gate where singleton"|"select enabled from private.business_selection_gate where singleton") echo f ;;',
    '"update private.business_auth_signup_gate set enabled=true where singleton") ;;',
    '"update private.business_auth_signup_gate set enabled=false where singleton") echo restored >'+quote(signupRestored)+' ;;',
    '"update private.business_selection_gate set enabled=false where singleton") '+quote(process.execPath)
      +' -e '+quote(mustAlreadyBeClosed)+' '+quote(selectionRestored)+' ;;',
    '"begin; insert into private.businesses("*" commit;") ;;',
    '*) exit 98 ;;','esac',
  ].join("\n"));
  return {bin,scope,status,login,signupRestored,selectionRestored};
}

async function launch(f){
  const child=spawn(process.execPath,[entry,"serve",f.scope,name,f.status,f.login],{
    env:{PATH:f.bin+":/usr/bin:/bin"},stdio:["ignore","pipe","pipe","ignore","pipe"],
    timeout:7000,
  });
  const streams={out:"",error:"",receipt:""};
  for(const [i,key] of [[1,"out"],[2,"error"],[4,"receipt"]]){
    child.stdio[i].setEncoding("utf8");
    child.stdio[i].on("data",chunk=>{streams[key]+=chunk;});
  }
  const [code,signal]=await once(child,"close");
  return {code,signal,...streams};
}

test("real setup entry classifies a rejected private origin, without forwarding input",async t=>{
  const p=fixture(t,{visibility:"public"});
  assert.deepEqual(await launch(p),{code:1,signal:null,out:"",error:"",receipt:"origin private_port_unverified\n"});
});

test("real setup entry rejects local key shape without echoing its value",async t=>{
  const p=fixture(t,{badKey:true});
  assert.deepEqual(await launch(p),{code:1,signal:null,out:"",error:"",receipt:"local_status key_shape_invalid\n"});
});

test("the real bound listener stops before gate restore if login writing fails",{skip:!hosted},async t=>{
  const p=fixture(t);
  writeFileSync(p.login,fieldCanary,{mode:0o600});
  let requests=0;
  // Only a synthetic loopback GoTrue admin response. No real Supabase or
  // phone, and no forwarded port/DNS/TLS. The HTTP listener itself is real.
  const auth=createServer((req,res)=>{
    req.resume();
    if(req.method!=="POST"||req.url!=="/auth/v1/admin/users"){
      res.writeHead(404).end();return;
    }
    requests++;
    res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({id:actor,user:{id:actor}}));
  });
  auth.listen(54321,"127.0.0.1");
  t.after(()=>{auth.closeAllConnections();auth.close();});
  await once(auth,"listening");
  const result=await launch(p);
  assert.equal(requests,1,"The real SDK did not reach the disposable admin fixture");
  assert.deepEqual(result,{code:1,signal:null,out:"",error:"",receipt:"listener login_write_failed\n"});
  assert.equal(readFileSync(p.signupRestored,"utf8"),"restored\n");
  // Observed from the actual selection-gate restore operation, not a
  // post-exit check that could pass only because the process died.
  assert.equal(readFileSync(p.selectionRestored,"utf8"),"closed\n");
  assert.equal(readFileSync(p.login,"utf8"),fieldCanary);
});
