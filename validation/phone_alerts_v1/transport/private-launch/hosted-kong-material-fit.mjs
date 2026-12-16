// #451 may run only the pinned offline configuration parser, never a gateway service.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { cachedImages } from "./cached-supabase-engine.mjs";
import { stageKongReadonlyMaterial,verifyCreatedKongReadonly,kongImageMetaFailures } from "./kong-readonly-material-plan.mjs";

const pin=cachedImages.find(({tag})=>tag==="public.ecr.aws/supabase/kong:2.8.1");
const id=/^[a-f0-9]{64}$/u;
const dirPattern=/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8}$/u;
const scopeLabel="org.depotflow.kong-material";
const parseTmp="/tmp";
const tmpOptions="rw,noexec,nosuid,nodev,size=33554432,mode=1777";
const parseCommand='uid=$(/usr/bin/id -u); case "$uid" in ""|*[!0-9]*) exit 1;; esac; [ "$uid" -gt 0 ]; mkdir -m 700 /tmp/depotflow-kong-parse; exec /usr/local/bin/kong config parse /home/kong/kong.yml --prefix /tmp/depotflow-kong-parse';
const parseArgs=["-ec",parseCommand];
const parseConfig=["KONG_DATABASE=off","KONG_ANONYMOUS_REPORTS=off","KONG_PLUGINS=bundled"];

function fail(stage,reason="other"){return Error("KONG_FIT image=kong stage="+stage+" reason="+reason);}
export const evidenceScope=(e)=>e.GITHUB_ACTIONS==="true"&&e.RUNNER_ENVIRONMENT==="github-hosted"&&
  e.GITHUB_EVENT_NAME==="pull_request"&&e.GITHUB_REPOSITORY==="NicoCipher/DepotFlow"&&e.GITHUB_REF==="refs/pull/451/merge"&&
  e.GITHUB_HEAD_REF==="review/private-phone-operator-enrollment-runtime-20261215"&&e.CODESPACES!=="true"&&
  e.DEPOTFLOW_SETUP_STACK_SMOKE==="DISPOSABLE_HOSTED_RUNNER_ONLY"&&e.DEPOTFLOW_KONG_DRAFT_EVENT==="true";
function exactCacheAbsent(error){
  const stderr=typeof error?.stderr==="string"?error.stderr.trim():"";
  const absent="No such image: "+pin.ref;
  return stderr===absent||stderr==="Error: "+absent||stderr==="Error response from daemon: "+absent;
}
export function cacheFailure(error,pull=false){
  const stage=pull?"pull":"inspect";
  if(error?.code==="ERR_CHILD_PROCESS_STDIO_MAXBUFFER")return fail(stage,"other");
  if(error?.killed===true||error?.code==="ETIMEDOUT")return fail(stage,"timeout");
  if(!pull&&exactCacheAbsent(error))return fail(stage,"absent");
  return fail(stage,"other");
}

export async function proveHostedKongReadonlyFit({dir,env,docker,stage,loadSource,reviewedSinglePrewarm=false,parseOnly=false}){
  if(!pin||!evidenceScope(env)||!dirPattern.test(dir)||typeof reviewedSinglePrewarm!=="boolean"||
    typeof parseOnly!=="boolean"||(parseOnly&&env.DEPOTFLOW_KONG_PARSE_ONLY!=="REVIEWED_OFFLINE_PARSE_ONLY"))throw fail("scope");
  const inspect=async()=>JSON.parse(await docker(["image","inspect","--format","{{json .}}",pin.ref],7_000));
  let image;
  try{image=await inspect();}
  catch(error){
    const first=cacheFailure(error);
    if(!reviewedSinglePrewarm||first.message!==fail("inspect","absent").message)throw first;
    // Replaces the existing full prewarm for this isolated evidence job. One
    // invocation only; no tag, authentication helper, alternate image, or retry.
    try{await docker(["image","pull","--platform","linux/amd64",pin.ref],100_000);}
    catch(error){throw cacheFailure(error,true);}
    try{image=await inspect();}
    catch(error){throw cacheFailure(error);}
  }
  const rejected=kongImageMetaFailures(image);
  if(rejected.length)throw Error("KONG_FIT image=kong stage=material reason=image rejected="+rejected.join(","));
  let material;
  try{material=await stage({dir,image,source:await loadSource()});}
  catch(error){throw fail("material",/^KONG_MATERIAL_(?:image|scope|material|staging|cleanup|source)$/u.test(error?.message??"")
    ?error.message.slice("KONG_MATERIAL_".length):"other");}
  const {plan}=material;
  let requested=false, created;
  const selector="label="+scopeLabel+"="+plan.scope;
  const owned=async()=>{
    const values=(await docker(["ps","-aq","--no-trunc","--filter",selector],5_000)).split("\n").filter(Boolean);
    if(values.length>1||values.some(value=>!id.test(value)))throw fail("identity");
    return values[0];
  };
  try{
    if(await owned())throw fail("identity");
    requested=true;
    try{
      created=await docker(["create","--pull","never","--network","none","--log-driver","none",
        "--cap-drop","ALL","--security-opt","no-new-privileges=true","--no-healthcheck",
        "--name",plan.scope,"--label",scopeLabel+"="+plan.scope,
        ...(parseOnly?["--read-only","--tmpfs",parseTmp+":"+tmpOptions,"--memory","128m","--pids-limit","32",
          ...parseConfig.flatMap(x=>["--env",x]),"--entrypoint","/bin/sh"]:["--entrypoint","/bin/false"]),
        ...plan.mounts.flatMap(m=>["--mount","type=bind,src="+m.Source+",dst="+m.Destination+",readonly"]),
        plan.image,...(parseOnly?parseArgs:[])],12_000);
    }catch{throw fail("create");}
    if(!id.test(created)||await owned()!==created)throw fail("identity");
    try{
      const actual=JSON.parse(await docker(["inspect","--format","{{json .}}",created],7_000));
      if (!parseOnly) {
        verifyCreatedKongReadonly(plan,{created,observed:actual});
        if(actual.Path!=="/bin/false")throw fail("inspection");
      } else {
        const host=actual.HostConfig, mounts=actual.Mounts??[];
        const memoryMounts=mounts.filter(m=>m.Type==="tmpfs");
        verifyCreatedKongReadonly(plan,{created,observed:{...actual,Mounts:mounts.filter(m=>m.Type!=="tmpfs")}});
        if(actual.Path!=="/bin/sh" || JSON.stringify(actual.Args)!==JSON.stringify(parseArgs) ||
          actual.Config?.User!=="kong" || host.ReadonlyRootfs!==true || host.Memory!==134217728 ||
          host.PidsLimit!==32 || !(host.CapDrop??[]).includes("ALL") ||
          !(host.SecurityOpt??[]).some(x=>x==="no-new-privileges=true"||x==="no-new-privileges") ||
          Object.keys(host.Tmpfs??{}).length!==1 || host.Tmpfs[parseTmp]!==tmpOptions ||
          memoryMounts.length>1 || memoryMounts.some(m=>m.Destination!==parseTmp) ||
          !parseConfig.every(pair=>actual.Config.Env?.filter(
            x=>x.startsWith(pair.split("=")[0]+"=")).join("")===pair)) throw fail("inspection");
      }
    }catch{throw fail("inspection");}
    if(parseOnly){
      if(await owned()!==created)throw fail("identity");
      let result;
      try{result=await docker(["start","--attach",created],20_000);}
      catch{throw fail("parse");}
      const state=JSON.parse(await docker(["inspect","--format","{{json .State}}",created],7_000));
      if(state.Status!=="exited"||state.ExitCode!==0||!/^parse successful[.!]?$/imu.test(result))throw fail("parse");
    }
  }finally{
    let failed=false;
    if(requested){
      try{
        let found=await owned();
        if(!created&&!found){
          for(let i=0;i<3&&!found;i++){await delay(250);found=await owned();}
        }
        if(found){
          if(id.test(created??"")&&found!==created)throw fail("cleanup");
          const named=await docker(["inspect","--format","{{.Name}}",found],5_000);
          if(named!=="/"+plan.scope)throw fail("cleanup");
          await docker(["rm","--force","--volumes",found],10_000);
        }
        if(await owned())throw fail("cleanup");
      }catch{failed=true;}
    }
    try{await material.close();}catch{failed=true;}
    if(failed)throw fail("cleanup");
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=process.argv[2], mode=process.argv[3], run=promisify(execFile);
  if(process.argv.length!==4||!["cache-only","reviewed-single-prewarm"].includes(mode)||
    !evidenceScope(process.env)||!dirPattern.test(dir??""))throw fail("scope");
  const docker=async(args,timeout)=>(await run("/usr/bin/docker",args,{cwd:dir,timeout,encoding:"utf8",
    maxBuffer:500*1024,env:{PATH:"/usr/bin:/bin",CI:"1",LC_ALL:"C",HOME:join(dir,"home"),
      DOCKER_HOST:"unix:///var/run/docker.sock",DOCKER_CONFIG:join(dir,"home")}})).stdout.trim();
  try{
    await proveHostedKongReadonlyFit({dir,env:process.env,docker,stage:stageKongReadonlyMaterial,
      reviewedSinglePrewarm:mode==="reviewed-single-prewarm",
      parseOnly:process.env.DEPOTFLOW_KONG_PARSE_ONLY==="REVIEWED_OFFLINE_PARSE_ONLY",
      loadSource:()=>readFile(new URL("./kong-upstream-v21190.fixture.txt",import.meta.url))});
    console.log(process.env.DEPOTFLOW_KONG_PARSE_ONLY==="REVIEWED_OFFLINE_PARSE_ONLY"
      ? "PASS: offline non-root Kong configuration parse and cleanup; no gateway was started."
      : "PASS: exact cached Kong material, stopped read-only inspection and cleanup; Kong did not start.");
  }catch(error){
    const report=typeof error?.message==="string"&&
      /^KONG_FIT image=kong stage=(?:scope|inspect|pull|material|identity|create|inspection|parse|cleanup) reason=(?:other|timeout|absent|image|scope|material|staging|cleanup|source)$/u.test(error.message)
      ?error.message:
        typeof error?.message==="string"&&/^KONG_FIT image=kong stage=material reason=image rejected=(?:id|digest|os|arch|user|tag)(?:,(?:id|digest|os|arch|user|tag)){0,5}$/u.test(error.message)
          ?error.message:"KONG_FIT image=kong stage=scope reason=other";
    console.error(report);
    process.exitCode=1;
  }
}
