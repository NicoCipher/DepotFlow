// #451 may parse config or exercise HTTPS inside one isolated container; no ports are exposed.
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
const gatewayArgs=["-ec","uid=$(/usr/bin/id -u)\ncase \"$uid\" in \"\"|*[!0-9]*) exit 1;; esac\n[ \"$uid\" -gt 0 ]\np=/tmp/depotflow-kong-gateway\nmkdir -m 700 \"$p\"\ncd \"$p\"\nexport TMPDIR=\"$p\"\n/usr/local/bin/kong start --prefix \"$p\" >\"$p/start.log\" 2>&1 || { echo gateway_boot_failed; exit 1; }\ntrap '/usr/local/bin/kong stop --prefix \"$p\" >/dev/null 2>&1 || true' EXIT\ncat >\"$p/probe.lua\" <<'LUA'\nlocal function probe(req, expected, cors)\n  local tls = ngx.socket.tcp()\n  tls:settimeout(1500)\n  assert(tls:connect(\"127.0.0.1\", 8443))\n  assert(tls:sslhandshake(nil, \"depotflow-kong-material.invalid\", true))\n  assert(tls:send(req))\n  local status = assert(tls:receive(\"*l\"))\n  assert(status:match(\"^HTTP/1%.1 \" .. expected .. \" \"))\n  local found, done = false, false\n  for _ = 1, 24 do\n    local header = assert(tls:receive(\"*l\"))\n    if header == \"\" then done = true; break end\n    if header:lower():match(\"^access%-control%-allow%-origin:%s*%*%s*$\") then found = true end\n  end\n  assert(done and found == cors)\n  tls:close()\nend\nlocal base = \"Host: depotflow-kong-material.invalid\\r\\nConnection: close\\r\\n\"\nprobe(\"OPTIONS /auth/v1/verify HTTP/1.1\\r\\n\" .. base ..\n  \"Origin: https://depotflow-kong-material.invalid\\r\\nAccess-Control-Request-Method: GET\\r\\n\\r\\n\", \"200\", true)\nprobe(\"GET /__depotflow_missing_route__ HTTP/1.1\\r\\n\" .. base .. \"\\r\\n\", \"404\", false)\nngx.say(\"gateway_https_success\")\nLUA\nresult=$(resty --http-conf 'lua_ssl_trusted_certificate /home/kong/localhost.crt; lua_ssl_verify_depth 1;' \"$p/probe.lua\" 2>\"$p/probe.log\") || { echo gateway_probe_failed; exit 1; }\n[ \"$result\" = gateway_https_success ] || { echo gateway_probe_failed; exit 1; }\n/usr/local/bin/kong stop --prefix \"$p\" >\"$p/stop.log\" 2>&1 || { echo gateway_stop_failed; exit 1; }\ntrap - EXIT\nprintf '%s\\n' gateway_https_success"];
const authRestProbe="local cjson = require(\"cjson.safe\")\nlocal function request(method, path, body, token)\n  local t = ngx.socket.tcp()\n  t:settimeout(1600)\n  assert(t:connect(\"127.0.0.1\",8443))\n  assert(t:sslhandshake(nil,\"depotflow-kong-material.invalid\",true))\n  local h=method..\" \"..path..\" HTTP/1.0\\r\\nHost: depotflow-kong-material.invalid\\r\\nConnection: close\\r\\n\"\n  if body then h=h..\"Content-Type: application/json\\r\\nContent-Length: \"..#body..\"\\r\\n\" end\n  if token then\n    assert(token:match(\"^[A-Za-z0-9_.%-]+$\") and #token<=4096)\n    h=h..\"Authorization: Bearer \"..token..\"\\r\\n\"\n  end\n  assert(t:send(h..\"\\r\\n\"..(body or \"\")))\n  local code=assert(tonumber(assert(t:receive(\"*l\")):match(\"^HTTP/1%.[01] (%d%d%d) \")))\n  local done=false\n  for _=1,32 do if assert(t:receive(\"*l\"))==\"\" then done=true;break end end\n  assert(done)\n  local full,why,bytes=t:receive(16385)\n  t:close()\n  assert(not full and why==\"closed\" and bytes and #bytes<=16384)\n  return code,bytes\nend\nlocal path=\"/rest/v1/phone_gateway_proof?select=marker\"\nlocal function ready(path)\n  for _=1,12 do\n    local ok,code,raw=pcall(request,\"GET\",path)\n    if ok and code==200 then return raw end\n    ngx.sleep(0.3)\n  end\n  error(\"fixture unavailable\")\nend\nready(\"/auth/v1/health\")\nlocal empty=assert(cjson.decode(ready(path)))\nassert(type(empty)==\"table\" and next(empty)==nil)\nlocal creds=assert(cjson.encode({email=\"phone-gateway@example.test\",password=\"FixtureOnlyForThisRun7!\"}))\nlocal signup=request(\"POST\",\"/auth/v1/signup\",creds)\nassert(signup==200 or signup==201)\nlocal code,raw=request(\"POST\",\"/auth/v1/token?grant_type=password\",creds)\nassert(code==200)\nlocal body=assert(cjson.decode(raw))\nassert(type(body.access_token)==\"string\" and body.access_token:match(\"^[^.]+%.[^.]+%.[^.]+$\"))\nlocal signed,rows=request(\"GET\",path,nil,body.access_token)\nlocal revealed=assert(cjson.decode(rows))\nassert(signed==200 and #revealed==1 and revealed[1].marker==\"private-fixture\")\nngx.say(\"gateway_signed_auth_rest_success\")";
const signedGatewayArgs=["-ec",gatewayArgs[1].replace('ngx.say("gateway_https_success")',authRestProbe)
  .replaceAll("gateway_https_success","gateway_signed_auth_rest_success")];

const gatewayConfig=[...parseConfig,"KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml",
  "KONG_PROXY_LISTEN=127.0.0.1:8443 ssl","KONG_ADMIN_LISTEN=off","KONG_STATUS_LISTEN=off",
  "KONG_STREAM_LISTEN=off","KONG_SSL_CERT=/home/kong/localhost.crt","KONG_SSL_CERT_KEY=/home/kong/localhost.key",
  "KONG_NGINX_DAEMON=on","KONG_NGINX_WORKER_PROCESSES=1","KONG_MEM_CACHE_SIZE=16m",
  "KONG_DNS_RESOLVER=127.0.0.1","KONG_PROXY_ACCESS_LOG=off"];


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

export async function proveHostedKongReadonlyFit({dir,env,docker,stage,loadSource,reviewedSinglePrewarm=false,parseOnly=false,gatewayOnly=false,syntheticAnchor}){
  if(!pin||!evidenceScope(env)||!dirPattern.test(dir)||typeof reviewedSinglePrewarm!=="boolean"||
    typeof parseOnly!=="boolean"||typeof gatewayOnly!=="boolean"||(parseOnly&&gatewayOnly)||
    (parseOnly&&env.DEPOTFLOW_KONG_PARSE_ONLY!=="REVIEWED_OFFLINE_PARSE_ONLY")||
    (gatewayOnly&&env.DEPOTFLOW_KONG_LOOPBACK_HTTPS!=="REVIEWED_CONTAINER_LOOPBACK_HTTPS"))throw fail("scope");
  const signed=syntheticAnchor!==undefined;
  if(signed&&(!gatewayOnly||reviewedSinglePrewarm||!id.test(syntheticAnchor)||
    env.DEPOTFLOW_PG17_SYNTHETIC_CHILDREN!=="REVIEWED_ISOLATED_CHILDREN"||
    env.DEPOTFLOW_KONG_AUTH_REST!=="REVIEWED_SHARED_LOOPBACK_ONLY"))throw fail("scope");
  const network=signed?"container:"+syntheticAnchor:"none";
  const checkSyntheticAnchor=async()=>{
    if(!signed)return;
    const a=JSON.parse(await docker(["inspect","--format","{{json .}}",syntheticAnchor],7_000)), h=a.HostConfig;
    const n=a.Config?.Labels?.["org.depotflow.pg17-fit"];
    const pg=cachedImages.find(x=>x.tag==="public.ecr.aws/supabase/postgres:17.11.0.002");
    const image=JSON.parse(await docker(["image","inspect","--format","{{json .}}",pg.ref],7_000));
    if(!/^[a-f0-9]{16}$/u.test(n??"")||a.Id!==syntheticAnchor||a.Name!=="/depotflow-pg17-ro-"+n||
      image.Id!==a.Image||image.Os!=="linux"||image.Architecture!=="amd64"||!image.RepoDigests?.includes(pg.ref)||
      a.State?.Status!=="running"||h?.NetworkMode!=="none"||h.LogConfig?.Type!=="none"||
      Object.keys(h.PortBindings??{}).length!==0||h.Privileged!==false)throw fail("identity");
  };
  const native=parseOnly||gatewayOnly, args=signed?signedGatewayArgs:gatewayOnly?gatewayArgs:parseArgs;
  const config=gatewayOnly?gatewayConfig:parseConfig;
  await checkSyntheticAnchor();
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
  try{material=await stage({dir,image,source:await loadSource(),...(signed?{env,syntheticChildren:true}:{})});}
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
      created=await docker(["create","--pull","never","--network",network,"--log-driver","none",
        "--cap-drop","ALL","--security-opt","no-new-privileges=true","--no-healthcheck",
        "--name",plan.scope,"--label",scopeLabel+"="+plan.scope,
        ...(native?["--read-only","--tmpfs",parseTmp+":"+tmpOptions,"--memory","128m","--pids-limit","32",
          ...config.flatMap(x=>["--env",x]),"--entrypoint","/bin/sh"]:["--entrypoint","/bin/false"]),
        ...plan.mounts.flatMap(m=>["--mount","type=bind,src="+m.Source+",dst="+m.Destination+",readonly"]),
        plan.image,...(native?args:[])],12_000);
    }catch{throw fail("create");}
    if(!id.test(created)||await owned()!==created)throw fail("identity");
    try{
      const actual=JSON.parse(await docker(["inspect","--format","{{json .}}",created],7_000));
      if (!native) {
        verifyCreatedKongReadonly(plan,{created,observed:actual});
        if(actual.Path!=="/bin/false")throw fail("inspection");
      } else {
        const host=actual.HostConfig, mounts=actual.Mounts??[];
        const memoryMounts=mounts.filter(m=>m.Type==="tmpfs");
        verifyCreatedKongReadonly(plan,{created,observed:{...actual,Mounts:mounts.filter(m=>m.Type!=="tmpfs")},expectedNetwork:network});
        if(actual.Path!=="/bin/sh" || JSON.stringify(actual.Args)!==JSON.stringify(args) ||
          actual.Config?.User!=="kong" || host.ReadonlyRootfs!==true || host.Memory!==134217728 ||
          host.PidsLimit!==32 || !(host.CapDrop??[]).includes("ALL") ||
          !(host.SecurityOpt??[]).some(x=>x==="no-new-privileges=true"||x==="no-new-privileges") ||
          Object.keys(host.Tmpfs??{}).length!==1 || host.Tmpfs[parseTmp]!==tmpOptions ||
          memoryMounts.length>1 || memoryMounts.some(m=>m.Destination!==parseTmp) ||
          !config.every(pair=>actual.Config.Env?.filter(
            x=>x.startsWith(pair.split("=")[0]+"=")).join("")===pair)) throw fail("inspection");
      }
    }catch{throw fail("inspection");}
    if(native){
      if(await owned()!==created)throw fail("identity");
      await checkSyntheticAnchor();
      let result;
      try{result=await docker(["start","--attach",created],signed?85_000:gatewayOnly?45_000:20_000);}
      catch(error){
        const reason=typeof error?.stdout==="string" ? error.stdout.trim() : "";
        if(gatewayOnly&&/^gateway_(boot|probe|stop)_failed$/u.test(reason))throw fail("gateway-"+reason.split("_")[1]);
        throw fail(gatewayOnly?"gateway":"parse");
      }
      const state=JSON.parse(await docker(["inspect","--format","{{json .State}}",created],7_000));
      if(state.Status!=="exited"||state.ExitCode!==0||state.OOMKilled===true||
        !(gatewayOnly?result===(signed?"gateway_signed_auth_rest_success":"gateway_https_success"):/^parse successful[.!]?$/imu.test(result)))
        throw fail(gatewayOnly?"gateway":"parse");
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
      gatewayOnly:process.env.DEPOTFLOW_KONG_LOOPBACK_HTTPS==="REVIEWED_CONTAINER_LOOPBACK_HTTPS",
      loadSource:()=>readFile(new URL("./kong-upstream-v21190.fixture.txt",import.meta.url))});
    console.log(process.env.DEPOTFLOW_KONG_LOOPBACK_HTTPS==="REVIEWED_CONTAINER_LOOPBACK_HTTPS"
      ? "PASS: pinned non-root gateway served trusted HTTPS, allowed preflight, rejected an unknown route, and stopped inside its isolated container."
      : process.env.DEPOTFLOW_KONG_PARSE_ONLY==="REVIEWED_OFFLINE_PARSE_ONLY"
      ? "PASS: offline non-root Kong configuration parse and cleanup; no gateway was started."
      : "PASS: exact cached Kong material, stopped read-only inspection and cleanup; Kong did not start.");
  }catch(error){
    const report=typeof error?.message==="string"&&
      /^KONG_FIT image=kong stage=(?:scope|inspect|pull|material|identity|create|inspection|parse|gateway|gateway-boot|gateway-probe|gateway-stop|cleanup) reason=(?:other|timeout|absent|image|scope|material|staging|cleanup|source)$/u.test(error.message)
      ?error.message:
        typeof error?.message==="string"&&/^KONG_FIT image=kong stage=material reason=image rejected=(?:id|digest|os|arch|user|tag)(?:,(?:id|digest|os|arch|user|tag)){0,5}$/u.test(error.message)
          ?error.message:"KONG_FIT image=kong stage=scope reason=other";
    console.error(report);
    process.exitCode=1;
  }
}
