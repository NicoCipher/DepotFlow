#!/usr/bin/env bash
# One real disposable stack. Official content is warmed before the single
# bootstrap, then the same private daemon route table denies every pull.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${DEPOTFLOW_SETUP_STACK_SMOKE:-} == DISPOSABLE_HOSTED_RUNNER_ONLY ]]
[[ ${RUNNER_TEMP:-} =~ ^/home/runner/work/_temp$ ]]
[[ $(git rev-parse HEAD) == "$GITHUB_SHA" && "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]
[[ $# -le 1 ]]
case "${1:-}" in
  "") mode=stack ;;
  --pg17-fit-only) mode=pg17-fixture ;;
  --pg17-sender-proof) mode=pg17-sender-proof ;;
  --kong-material-only) mode=kong-material ;;
  --kong-material-with-reviewed-prewarm) mode=kong-material-prewarm ;;
  --kong-auth-rest-proof) mode=kong-auth-rest-proof ;;
  *) exit 1 ;;
esac
private_root=$(mktemp -d "$RUNNER_TEMP/depotflow-launch-proof-XXXXXXXX")
trap 'rm -rf -- "$private_root"' EXIT
mkdir "$private_root/home"
if [[ "$mode" == kong-material || "$mode" == kong-material-prewarm ]]; then
  kong_mode=cache-only
  [[ "$mode" != kong-material-prewarm ]] || kong_mode=reviewed-single-prewarm
  node validation/phone_alerts_v1/transport/private-launch/hosted-kong-material-fit.mjs "$private_root" "$kong_mode"
  exit 0
fi
if [[ "$mode" == pg17-sender-proof ]]; then
  [[ "${GITHUB_EVENT_NAME:-}" == pull_request && "${GITHUB_REPOSITORY:-}" == NicoCipher/DepotFlow &&
     "${GITHUB_REF:-}" == refs/pull/451/merge &&
     "${GITHUB_HEAD_REF:-}" == review/private-phone-operator-enrollment-runtime-20261215 &&
     "${DEPOTFLOW_KONG_DRAFT_EVENT:-}" == true && "${CODESPACES:-}" != true &&
     "${DEPOTFLOW_PG17_SYNTHETIC_CHILDREN:-}" == REVIEWED_ISOLATED_CHILDREN &&
     "${DEPOTFLOW_PG17_SENDER_PROOF:-}" == REVIEWED_PG17_SINGLE_CLAIM_ONLY ]] || exit 1
  node --input-type=module - "$private_root" <<'PGPROOF'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { cachedImages } from "./validation/phone_alerts_v1/transport/private-launch/cached-supabase-engine.mjs";
const work=process.argv[2];
const {tag,ref}=cachedImages.find(x=>x.tag==="public.ecr.aws/supabase/postgres:17.11.0.002");
assert.match(ref,/^public\.ecr\.aws\/supabase\/postgres@sha256:[a-f0-9]{64}$/u);
const docker=(args,timeout=8000)=>execFileSync("/usr/bin/docker",args,{timeout,encoding:"utf8",maxBuffer:500*1024,
  stdio:["ignore","pipe","pipe"],cwd:work,env:{PATH:"/usr/bin:/bin",LC_ALL:"C",HOME:join(work,"home"),
  DOCKER_CONFIG:join(work,"home"),DOCKER_HOST:"unix:///var/run/docker.sock"}}).trim();
try { docker(["image","inspect","--format","{{.Id}}",ref]); }
catch (e) {
  const absent=("No such image: "+ref);
  if(!["Error: "+absent,"Error response from daemon: "+absent,absent].includes(String(e?.stderr??"").trim()))
    throw Error("PG17 cache inspection failed");
  try { docker(["pull","--platform","linux/amd64",ref],100_000); }
  catch { throw Error("Pinned PG17 fixture image is unavailable"); }
}
const image=JSON.parse(docker(["image","inspect","--format","{{json .}}",ref]));
assert.ok(/^sha256:[a-f0-9]{64}$/u.test(image?.Id??"")&&image.Os==="linux"&&image.Architecture==="amd64"&&image.RepoDigests?.includes(ref));
docker(["image","tag",image.Id,tag]);
PGPROOF
  node validation/phone_alerts_v1/transport/private-launch/hosted-phone-sender-pg-proof.mjs "$private_root"
  exit 0
fi
if [[ "$mode" == kong-auth-rest-proof ]]; then
  [[ "${GITHUB_EVENT_NAME:-}" == pull_request && "${GITHUB_REPOSITORY:-}" == NicoCipher/DepotFlow &&
     "${GITHUB_REF:-}" == refs/pull/451/merge &&
     "${GITHUB_HEAD_REF:-}" == review/private-phone-operator-enrollment-runtime-20261215 &&
     "${DEPOTFLOW_KONG_DRAFT_EVENT:-}" == true &&
     "${DEPOTFLOW_KONG_AUTH_REST:-}" == REVIEWED_SHARED_LOOPBACK_ONLY &&
     "${DEPOTFLOW_PG17_SYNTHETIC_CHILDREN:-}" == REVIEWED_ISOLATED_CHILDREN &&
     "${DEPOTFLOW_KONG_LOOPBACK_HTTPS:-}" == REVIEWED_CONTAINER_LOOPBACK_HTTPS ]] || exit 1
  node --input-type=module - "$private_root" <<'PROOF'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { cachedImages } from "./validation/phone_alerts_v1/transport/private-launch/cached-supabase-engine.mjs";
const wanted=new Set(["postgres:17.11.0.002","gotrue:v2.197.0","postgrest:v16.4","kong:2.8.1"]
  .map(tag=>"public.ecr.aws/supabase/"+tag));
const pins=cachedImages.filter(x=>wanted.has(x.tag));
assert.equal(pins.length,4);
const work=process.argv[2];
const docker=(args, timeout=8000)=>execFileSync("/usr/bin/docker",args,{timeout,encoding:"utf8",maxBuffer:500*1024,
  stdio:["ignore","pipe","pipe"],cwd:work,
  env:{PATH:"/usr/bin:/bin",LC_ALL:"C",HOME:join(work,"home"),DOCKER_CONFIG:join(work,"home"),
       DOCKER_HOST:"unix:///var/run/docker.sock"}}).trim();
for (const {tag,ref} of pins) {
  assert.match(ref,/^public\.ecr\.aws\/supabase\/[a-z]+@sha256:[a-f0-9]{64}$/u);
  try { docker(["image","inspect","--format","{{.Id}}",ref]); }
  catch {
    try { docker(["pull","--platform","linux/amd64",ref],100000); }
    catch { throw Error("Pinned synthetic fixture image not available"); }
  }
  const image=JSON.parse(docker(["image","inspect","--format","{{json .}}",ref]));
  assert.ok(/^sha256:[a-f0-9]{64}$/u.test(image?.Id??"")&&image.Os==="linux"&&image.Architecture==="amd64"&&image.RepoDigests?.includes(ref));
  docker(["image","tag",image.Id,tag]);
}
PROOF
  node validation/phone_alerts_v1/transport/private-launch/hosted-phone-auth-rest-proof.mjs "$private_root"
  exit 0
fi
if [[ "$mode" == stack ]]; then
  curl --fail --silent --show-error --location --max-time 100 \
    https://github.com/supabase/cli/releases/download/v2.119.0/supabase_2.119.0_linux_amd64.tar.gz \
    --output "$private_root/official-supabase.tar.gz"
  printf '%s  %s\n' bf1c3ae93be98533eb8a3105dbf4564bd0b2d9dc24690d8a920f980ef975c1b4 \
    "$private_root/official-supabase.tar.gz" | sha256sum --check --status
  tar -xzf "$private_root/official-supabase.tar.gz" --no-same-owner -C "$private_root" supabase supabase-go
  chmod 700 "$private_root/supabase" "$private_root/supabase-go"
fi
# Material bootstrap only: no enrollment process, app, phone or sender runs.
node --input-type=module - "$private_root" "$mode" <<'NODE'
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { request } from "node:http";
import { promisify } from "node:util";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import { cachedImages,cachedNetwork } from "./validation/phone_alerts_v1/transport/private-launch/cached-supabase-engine.mjs";
import { proveHostedCachedPilotStack } from "./validation/phone_alerts_v1/transport/private-launch/codespace-enrollment-local-stack.mjs";
import { verifyHostedPg17ReadonlyFit } from "./validation/phone_alerts_v1/transport/private-launch/hosted-pg17-readonly-fit.mjs";
const dir=process.argv[2], home=join(dir,"home"), source=process.cwd();
const cli=join(dir,"supabase");
const localDb="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const run=promisify(execFile);
const common={PATH:"/usr/local/bin:/usr/bin:/bin",HOME:home,CI:"1",DO_NOT_TRACK:"1",SUPABASE_NO_UPDATE_NOTIFIER:"1"};
const call=async(program,args,{cwd=dir,timeout=6000,engineHost,goBinary}={})=>{
  try{
    const result=await run(program,args,{cwd,timeout,encoding:"utf8",maxBuffer:500*1024,
      env:{...common,...(engineHost?{DOCKER_HOST:engineHost,DOCKER_CONFIG:join(home,".docker")}:{}) ,...(goBinary?{SUPABASE_GO_BINARY:goBinary}:{})}});
    return result.stdout.trim();
  }catch(error){
    // Fixed test operation labels only: raw CLI errors may have local credentials.
    if(program===cli){
      const stderr=String(error?.stderr??"");
      const fixed=[
        ["companion_missing",/supabase-go.*(?:missing|not found)|could not find.*go binary/i],
        ["engine_scope_refusal",/Disposable Docker request refused/i],
        ["cli_flags",/unknown (?:command|flag)|unrecognized option/i],
        ["engine_connect",/cannot connect|dial unix|docker daemon|client version|server API version/i],
        ["image_cache",/inspect docker image|pull docker image|image.+not found/i],
        ["bridge_configuration",/failed to create docker network/i],
        ["container_create",/failed to create docker container|docker container.+mount|invalid mount/i],
        ["container_start",/failed to start docker container|driver failed programming external connectivity/i],
        ["database_connection",/connecting to local database|failed to connect to (?:postgres|database)|connection refused/i],
        ["health_check",/container is not ready|not healthy|error checking container health|does not have a healthcheck/i],
        ["missing_config",/failed to open|invalid (?:config|settings)|configuration file|error parsing config/i],
        ["docker_response",/error response from daemon|invalid character|failed to display json stream/i],
      ].find(([,pattern])=>pattern.test(stderr))?.[0]??(error?.killed?"deadline":"unknown");
      throw Error("Supabase cached command failed ["+fixed+"]");
    }
    throw Error("Disposable native-stage command refused ("+(program==="docker"||program==="psql"||program==="ss"?program:"other")+")");
  }
};
const pg=cachedImages.find(({tag})=>tag==="public.ecr.aws/supabase/postgres:17.11.0.002");
assert.ok(pg,"Expected exact PG17 cache pin");
async function proveCachedPg(){
  let image;
  try{image=JSON.parse(await call("docker",["image","inspect","--format","{{json .}}",pg.tag]));}
  catch{throw Error("Exact PG17 local image missing; fit-only mode never pulls");}
  await verifyHostedPg17ReadonlyFit({dir,image,call});
}
if(process.argv[3]==="pg17-fixture"){
  await proveCachedPg();
  console.log("PG17 mount fit only; the full Supabase bootstrap and phone were not run.");
}else{
  assert.equal(process.argv[3],"stack");
  for(const {tag,ref} of cachedImages){
    // Explicit digest fetch occurs only on this disposable CI runner, before
    // the boundary. Reuse a matching local content address when present.
    if(!(await call("docker",["image","inspect","--format","{{.Id}}",ref]).catch(()=>null)))
      await call("docker",["pull","--platform","linux/amd64",ref],{timeout:100_000});
    const pinned=JSON.parse(await call("docker",["image","inspect","--format","{{json .}}",ref]));
    assert.ok(pinned.Os==="linux"&&pinned.Architecture==="amd64"&&pinned.RepoDigests.includes(ref));
    await call("docker",["image","tag",pinned.Id,tag]);
    if(tag===pg.tag)await proveCachedPg();
  }
  const till=Date.now()+8*60_000;
  const admitted=()=>Date.now()<till;
  const proof=await proveHostedCachedPilotStack({
    state:{source,dir},localDb,call,cli,admitted,
    async probe(broker){
      const socket=broker.host.slice("unix://".length);
      assert.equal((await stat(socket)).mode&0o777,0o600);
      const ask=(method,path)=>new Promise((yes,no)=>{
        const q=request({socketPath:socket,method,path,timeout:3000},r=>{r.resume();r.once("end",()=>yes(r.statusCode));});
        q.on("error",no);q.on("timeout",()=>q.destroy());q.end();
      });
      assert.equal(await ask("POST","/v1.48/images/create?fromImage=127.0.0.1:1/never-forward-this"),403);
      assert.equal(await ask("POST","/v1.48/build"),403);
      assert.equal(await ask("GET","/v1.48/containers/unrelated-private-container/json"),404);
      assert.equal(broker.refusals().registry_pull_denied,1);
      assert.equal(broker.refusals().image_build_denied,1);
    },
  });
  try{
    const value=await proof.status();
    assert.match(value,/^API_URL="http:\/\/127[.]0[.]0[.]1:54321"$/m);
    assert.match(value,/^DB_URL="postgresql:\/\/postgres:postgres@127[.]0[.]0[.]1:54322\/postgres"$/m);
    assert.equal(await call("psql",[localDb,"-XAt","-c",
      "select (to_regclass('private.business_memberships') is not null)::text"]),"true");
    assert.equal(proof.refusals().registry_pull_denied,1,"Only the deliberate negative control may attempt a pull");
    assert.equal(proof.refusals().image_build_denied,1);
    console.log("PASS: one actual pinned Supabase stack started with six exact cached images while image pull/build and unrelated container access were refused.");
  }finally{
    await proof.stop();
  }
  assert.equal((await call("docker",["network","ls","--format","{{.Name}}"])).split("\n").includes(cachedNetwork),false);
  console.log("PASS: bounded private Docker socket and its isolated local stack were removed.");
}
NODE
