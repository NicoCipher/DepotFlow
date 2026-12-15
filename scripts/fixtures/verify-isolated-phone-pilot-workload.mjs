// Host-prerequisite proof only; uses the already-running disposable
// signed checkout stack. No forwarded server, production, or provider.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const project="depotflow-business-browser-ci";
const api="http://127.0.0.1:54321", db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const workload="#!/bin/bash\nset -euo pipefail\n# Every credential is on the one-time inherited stdin pipe, never arguments,\n# Docker environment or output. Only the non-secret nonce digest is returned.\nfor field in nonce role password jwt public_key owner depot deployment; do\n  IFS= read -r \"$field\"\ndone\ntest \"$(id -u)\" = 65534\ngrep -qE '^NoNewPrivs:[[:space:]]+1$' /proc/self/status\ngrep -qE '^CapEff:[[:space:]]+0+$' /proc/self/status\ntest ! -e /var/run/docker.sock && test ! -e /workspace\ntest -z \"${GITHUB_TOKEN:-}\" && test -z \"${DEPOTFLOW_TEST_PHONE_SEAL_KEY:-}\"\nif awk '$2==\"00000000\"{found=1} END{exit !found}' /proc/net/route; then exit 1; fi\n[[ \"$nonce\" =~ ^[a-f0-9]{64}$ && \"$role\" =~ ^df_enroll_[a-f0-9]{12}$ &&\n   \"$deployment\" =~ ^fixture_[a-f0-9]{24}$ &&\n   \"$owner\" =~ ^[0-9a-f-]{36}$ && \"$depot\" =~ ^[0-9a-f-]{36}$ &&\n   \"$jwt\" =~ ^[A-Za-z0-9_.-]+$ && \"$public_key\" =~ ^sb_publishable_[A-Za-z0-9_-]+$ ]]\npg(){\n  PGPASSWORD=\"$password\" PGCONNECT_TIMEOUT=2 psql -h pilot-db -p 5432 -d postgres -U \"$role\" -XAtq -v ON_ERROR_STOP=1\n}\ntest \"$(printf 'select session_user;\\n' | pg)\" = \"$role\"\nq=\"select (x->>'ownerId')||'|'||(x->>'depotId') from (select phone_enrollment_stage.binding_scope('$deployment','$owner','$depot') as x) v;\"\ntest \"$(printf '%s\\n' \"$q\" | pg)\" = \"$owner|$depot\"\nif printf 'select 1 from phone_enrollment_stage.preview_pin;\\n' | pg >/dev/null 2>&1; then exit 1; fi\n# curl configuration travels through a private pipe, not shell argv.\nprintf 'url = \"http://pilot-auth:8000/auth/v1/user\"\\nheader = \"apikey: %s\"\\nheader = \"Authorization: Bearer %s\"\\n' \\\n  \"$public_key\" \"$jwt\" | curl --config - --fail --silent --max-time 4 --max-filesize 16384 |\n  grep -E '\"id\"[[:space:]]*:[[:space:]]*\"'\"$owner\"'\"' >/dev/null\nprintf 'private-phone-workload-v1:%s' \"$nonce\" | sha256sum | awk '{print $1}'\n";

function docker(args,input,timeout=8000){
  try{
    return execFileSync("docker",args,{encoding:"utf8",stdio:["pipe","pipe","pipe"],input,timeout,maxBuffer:16_384}).trim();
  }catch{throw Error("Disposable workload Docker operation refused");}
}

export function verifyIsolatedPhoneWorkload({scopeEnv,jwt,owner,depot}){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.match(process.env.RUNNER_TEMP,/^\/home\/runner\/.+/);
  assert.equal(process.env.API_URL,api);
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.DB_URL,db);
  assert.match(owner,uuid);assert.match(depot,uuid);
  assert.ok(typeof jwt==="string"&&jwt.length<4096&&jwt.split(".").length===3);
  const publicKey=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  assert.ok(/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey??""));
  const role=scopeEnv.DEPOTFLOW_TEST_PHONE_DB_LOGIN, password=scopeEnv.DEPOTFLOW_TEST_PHONE_DB_PASSWORD;
  const deployment=scopeEnv.DEPOTFLOW_TEST_PHONE_PIN;
  assert.ok(/^df_enroll_[0-9a-f]{12}$/.test(role??"")&&/^[A-Za-z0-9_-]{43}$/.test(password??"")&&
    /^fixture_[a-f0-9]{24}$/.test(deployment??""));
  const stack=(kind)=>{
    const name="supabase_"+kind+"_"+project;
    const [id,image,label]=docker(["inspect","--type","container","--format",
      '{{.Id}} {{.Image}} {{index .Config.Labels "com.supabase.cli.project"}}',name]).split(" ");
    assert.ok(/^[a-f0-9]{64}$/.test(id)&&/^sha256:[a-f0-9]{64}$/.test(image));
    assert.equal(label,project);
    return {id,image};
  };
  const database=stack("db"), auth=stack("kong");
  const declared=JSON.parse(docker(["image","inspect","--format","{{json .Config.Volumes}}",database.image]));
  const volumeOverrides=[];
  for(const path of Object.keys(declared??{})){
    if(path!=="/var/lib/postgresql/data")throw Error("Disposable child image volume not reviewed");
    volumeOverrides.push("--tmpfs",path+":ro,noexec,nosuid,nodev,size=65536");
  }
  const suffix=randomBytes(8).toString("hex");
  const network="df-disposable-phone-"+suffix;
  const name=network+"-child";
  const nonce=randomBytes(32).toString("hex");
  let netId, child, dbLinked=false, authLinked=false;
  let phase="network";
  try{
    netId=docker(["network","create","--driver","bridge","--internal","--opt","com.docker.network.bridge.gateway_mode_ipv4=isolated",
      "--label","org.depotflow.scope=disposable-phone-workload",network]);
    assert.match(netId,/^[a-f0-9]{64}$/);
    assert.equal(docker(["network","inspect","--format",
      '{{.Internal}} {{.EnableIPv6}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}}',netId]),"true false isolated");
    phase="stack-peer-bindings";
    docker(["network","connect",netId,database.id]);dbLinked=true;
    docker(["network","connect",netId,auth.id]);authLinked=true;
    const peerIP=id=>{
      const address=docker(["inspect","--format",
        '{{with index .NetworkSettings.Networks "'+network+'"}}{{.IPAddress}}{{end}}',id]);
      assert.ok(/^(?:[0-9]{1,3}[.]){3}[0-9]{1,3}$/.test(address));
      return address;
    };
    const databaseIP=peerIP(database.id), authIP=peerIP(auth.id);
    phase="child-create";
    child=docker(["create","--pull","never","-i","--network",netId,"--name",name,"--user","65534:65534",
      "--read-only","--cap-drop","ALL","--security-opt","no-new-privileges:true","--pids-limit","48",
      "--no-healthcheck","--dns","127.0.0.1","--add-host","pilot-db:"+databaseIP,"--add-host","pilot-auth:"+authIP,
      ...volumeOverrides,"--entrypoint","/bin/bash",database.image,"-c",workload]);
    assert.match(child,/^[a-f0-9]{64}$/);
    phase="child-verify";
    assert.equal(docker(["inspect","--format","{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}} {{len .HostConfig.PortBindings}} {{len .HostConfig.Binds}} {{.Image}}",child]),
      "65534:65534 true false 0 0 "+database.image);
    phase="child-exercise";
    const challenge=createHash("sha256").update("private-phone-workload-v1:"+nonce).digest("hex");
    const reply=docker(["start","--attach","--interactive",child],
      [nonce,role,password,jwt,publicKey,owner,depot,deployment].join("\n")+"\n",20_000);
    if(reply!==challenge)throw Error("Private child challenge did not match");
  }catch{throw Error("Disposable private workload check failed at "+phase);}
  finally{
    // No other containers, networks or workspaces are eligible for cleanup.
    let clean=true;
    const remove=(args)=>{try{docker(args);}catch{clean=false;}};
    if(child)remove(["rm","--force","--volumes",child]);
    if(authLinked)remove(["network","disconnect",netId,auth.id]);
    if(dbLinked)remove(["network","disconnect",netId,database.id]);
    if(netId)remove(["network","rm",netId]);
    if(!clean)throw Error("Disposable workload cleanup did not finish");
  }
  console.log("PASS: isolated unprivileged workload reached only disposable Auth and PostgreSQL with the restricted login; exact child challenge and teardown verified.");
}
