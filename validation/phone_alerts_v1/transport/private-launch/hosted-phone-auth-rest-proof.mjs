// Private synthetic CI exercise only. No host listener, network egress, physical phone or provider.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cachedImages } from "./cached-supabase-engine.mjs";
import { verifyHostedPg17ReadonlyFit } from "./hosted-pg17-readonly-fit.mjs";
import { evidenceScope, proveHostedKongReadonlyFit } from "./hosted-kong-material-fit.mjs";
import { stageKongReadonlyMaterial } from "./kong-readonly-material-plan.mjs";
import { runSyntheticChildren } from "./hosted-phone-auth-rest-children.mjs";

const stopped=(phase)=>new Error("PRIVATE_AUTH_REST_PROOF phase="+phase);
const argsScope=(env)=>evidenceScope(env)&&
  env.DEPOTFLOW_KONG_AUTH_REST==="REVIEWED_SHARED_LOOPBACK_ONLY"&&
  env.DEPOTFLOW_PG17_SYNTHETIC_CHILDREN==="REVIEWED_ISOLATED_CHILDREN"&&
  env.DEPOTFLOW_KONG_LOOPBACK_HTTPS==="REVIEWED_CONTAINER_LOOPBACK_HTTPS"&&
  env.DEPOTFLOW_KONG_PARSE_ONLY!=="REVIEWED_OFFLINE_PARSE_ONLY";
const pins=Object.freeze(Object.fromEntries(["postgres:17.11.0.002","gotrue:v2.197.0","postgrest:v16.4","kong:2.8.1"]
  .map(k=>[k,cachedImages.find(p=>p.tag==="public.ecr.aws/supabase/"+k)])));
const qArgs=["-XAtqwv","ON_ERROR_STOP=1"];
const psql=(exec,user,host,sql)=>exec(["psql",...qArgs,"-h",host,"-p","5432","-U",user,"-d","postgres","-c",sql]);
const fixtureSql="CREATE TABLE public.phone_gateway_proof(marker text NOT NULL); "+
  "INSERT INTO public.phone_gateway_proof VALUES ('private-fixture'); "+
  "ALTER TABLE public.phone_gateway_proof ENABLE ROW LEVEL SECURITY; "+
  "GRANT SELECT ON public.phone_gateway_proof TO anon, authenticated; "+
  "CREATE POLICY phone_gateway_signed_read ON public.phone_gateway_proof FOR SELECT TO authenticated "+
  "USING ((nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub') IS NOT NULL)";

export async function seedPrivateGatewayProof(exec,password){
  // Only the freshly generated 24-byte URL-safe PG fixture password may cross into this SQL text.
  if(typeof password!=="string"||!/^[-_A-Za-z0-9]{32}$/u.test(password))throw stopped("seed");
  await psql(exec,"supabase_admin","/var/run/postgresql","ALTER USER authenticator WITH PASSWORD '"+password+
    "'; ALTER USER supabase_auth_admin WITH PASSWORD '"+password+"'; "+fixtureSql);
  for(const role of ["authenticator","supabase_auth_admin"])
    if(await psql(exec,role,"127.0.0.1","select current_user")!==role)throw stopped("role");
}

export async function provePrivateAuthRest({dir,env,docker,pgFit=verifyHostedPg17ReadonlyFit,
  kongFit=proveHostedKongReadonlyFit,children=runSyntheticChildren,seed=seedPrivateGatewayProof,stage=stageKongReadonlyMaterial,
  loadSource=()=>readFile(new URL("./kong-upstream-v21190.fixture.txt",import.meta.url))}){
  if(!argsScope(env)||typeof docker!=="function"||!/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8}$/u.test(dir))
    throw stopped("scope");
  // Cache only. Never pull from this driver. All four exact pins are checked before any mutation.
  const images={};
  for(const [role,pin] of Object.entries(pins)){
    let image;
    try{image=JSON.parse(await docker(["image","inspect","--format","{{json .}}",pin.ref],7_000));}
    catch{throw stopped("cache");}
    if(!/^sha256:[a-f0-9]{64}$/u.test(image?.Id??"")||!image.RepoDigests?.includes(pin.ref)||
      image.Os!=="linux"||image.Architecture!=="amd64"||Object.values(images).some(x=>x.Id===image.Id))
      throw stopped("cache");
    images[role]=image;
  }
  const call=(program,args,{timeout=6_000}={})=>{
    if(program!=="docker")throw stopped("command");
    return docker(args,timeout);
  };
  await pgFit({dir,image:images["postgres:17.11.0.002"],call,async onReady({created,exec,syntheticPassword}){
    try{await seed(exec,syntheticPassword);}
    catch{throw stopped("seed");}
    await children({env,docker,anchor:created,authImage:images["gotrue:v2.197.0"].Id,
      restImage:images["postgrest:v16.4"].Id,password:syntheticPassword,
      callback:async(anchor)=>{
        if(anchor!==created)throw stopped("anchor");
        await kongFit({dir,env,docker,stage,loadSource,gatewayOnly:true,syntheticAnchor:anchor});
      }});
  }});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const env=process.env, dir=process.argv[2], run=promisify(execFile);
  try{
    if(process.argv.length!==3||!argsScope(env)||!/^[a-f0-9]{40}$/u.test(env.GITHUB_SHA??"")||
      !/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8}$/u.test(dir??""))throw stopped("scope");
    const safe={PATH:"/usr/bin:/bin",LC_ALL:"C",HOME:join(dir,"home"),CI:"1"};
    const current=(await run("/usr/bin/git",["rev-parse","HEAD"],{timeout:4000,encoding:"utf8",env:safe})).stdout.trim();
    if(current!==env.GITHUB_SHA)throw stopped("scope");
    const docker=async(args,timeout)=>(await run("/usr/bin/docker",args,{cwd:dir,timeout,encoding:"utf8",maxBuffer:500*1024,
      env:{...safe,DOCKER_HOST:"unix:///var/run/docker.sock",DOCKER_CONFIG:join(dir,"home")}})).stdout.trim();
    await provePrivateAuthRest({dir,env,docker});
    console.log("PASS: anonymous denial and signed Auth/PostgREST through isolated Kong HTTPS; all fixtures removed.");
  }catch(e){
    console.error(/^PRIVATE_AUTH_REST_PROOF phase=(scope|cache|command|anchor|seed|role)$/u.test(e?.message??"")
      ?e.message:"PRIVATE_AUTH_REST_PROOF phase=integration");
    process.exitCode=1;
  }
}
