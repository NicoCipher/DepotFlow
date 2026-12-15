// Private staging executable. Does not launch, resume, forward or stop Codespaces itself.
// An independent operator must arm outside shutdown first, and authorize one device only.
import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { exactOperatorProgram,exactOperatorBinary,localOperatorDockerEnv } from "./trusted-private-program.mjs";
import { openReviewedOperatorEnrollmentGate } from "./codespace-enrollment-operator-gate.mjs";

const repoPath=fileURLToPath(new URL("../../../../",import.meta.url));
const localApi="http://127.0.0.1:54321";
const localDb="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const run=promisify(execFile);
const handoffModes=new Set(["--prepare-private-phone-device"]);
const systemEnv={SUPABASE_NO_UPDATE_NOTIFIER:"1",DO_NOT_TRACK:"1",PATH:"/usr/local/bin:/usr/bin:/bin:/usr/lib/postgresql/16/bin:/usr/lib/postgresql/17/bin",
  PGCONNECT_TIMEOUT:"3",GIT_OPTIONAL_LOCKS:"0",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null"};
const sourceArgs=["archive","--format=tar"];
function boundedArgs(){
  const [mode,receipt,...extra]=process.argv.slice(2);
  if(!handoffModes.has(mode)||extra.length||typeof receipt!=="string"||!isAbsolute(receipt))throw Error("arguments");
  return receipt;
}
const sqlSettings=["-XAtq","-v","ON_ERROR_STOP=1"];
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const shortSecret=()=>randomBytes(32).toString("base64url");
function cleanStatus(output){
  const env=new Map();
  for(const line of output.trim().split("\n")){
    const match=/^([A-Z_]+)="([^"\r\n]*)"$/.exec(line);
    if(!match)continue;
    if(env.has(match[1]))throw Error("duplicate local status");
    env.set(match[1],match[2]);
  }
  if(env.get("API_URL")!==localApi||env.get("DB_URL")!==localDb||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.get("PUBLISHABLE_KEY")??"")||
    !/^sb_secret_[A-Za-z0-9_-]+$/.test(env.get("SECRET_KEY")??""))throw Error("untrusted local status");
  return {key:env.get("PUBLISHABLE_KEY"),admin:env.get("SECRET_KEY")};
}
function makeCall(state){
  return async(program,args,{cwd=state.dir,independent=false,timeout=6000,engineHost,goBinary}={})=>{
    const max=independent?timeout:Math.min(timeout,(state.gate?.admit()?.cutoff??0)-Date.now());
    if(max<1)throw Error("lease");
    const bin=program.startsWith("/")?exactOperatorBinary(program):exactOperatorProgram(program);
    const env=program==="docker"?localOperatorDockerEnv(state.home):{...systemEnv,HOME:state.home,
      ...(engineHost?{DOCKER_HOST:engineHost,DOCKER_CONFIG:join(state.home,".docker")}:{}) ,
      ...(goBinary?{SUPABASE_GO_BINARY:exactOperatorBinary(goBinary)}:{})};
    return (await run(bin,args,{cwd,env,timeout:max,encoding:"utf8",
      maxBuffer:256*1024,killSignal:"SIGTERM"})).stdout.trim();
  };
}
async function prepArtifact(state){
  const {call,source,home}=state;
  const sha=state.gate.admit()?.sha;
  if(!sha)throw Error("source pin");
  const archive=join(state.dir,"review.tar");
  await call("git",[...sourceArgs,"--output="+archive,sha],{cwd:repoPath,timeout:20_000});
  await call("tar",["-xf",archive,"-C",source],{timeout:20_000});
  // Use existing cached lockfile bytes only. No dependency download or lifecycle scripts.
  // Repo and package setup are not permitted to supply a Node/npm binary.
  const cache=await realpath("/usr/local/share/depotflow-phone-pilot/npm-cache");
  const info=await stat(cache);
  if(cache!=="/usr/local/share/depotflow-phone-pilot/npm-cache"||info.uid!==0||!info.isDirectory()||(info.mode&0o022)!==0)throw Error("Reviewed offline dependency cache missing");
  await cp(cache,join(home,".npm"),{recursive:true,verbatimSymlinks:true});
  await call("npm",["ci","--offline","--ignore-scripts","--no-audit","--no-fund"],{cwd:source,timeout:90_000});
  const file=join(source,"src/lib/phone-alerts/private-enrollment-adapter.ts");
  const ordinary=await readFile(file,"utf8"), anchor="  return null;\n}";
  if(ordinary.split(anchor).length!==2)throw Error("adapter seam changed");
  await writeFile(file,'import { stagedOperatorEnrollment } from "../../../scripts/fixtures/phone-enrollment-store-pg.mjs";\n'+
    ordinary.replace(anchor,"  return stagedOperatorEnrollment();\n}"));
  const next=join(source,"next.config.ts");
  const config=await readFile(next,"utf8"), cfg="const nextConfig: NextConfig = {";
  if(config.split(cfg).length!==2)throw Error("build seam changed");
  await writeFile(next,config.replace(cfg,cfg+'\n  output:"standalone",'));
}
async function buildArtifact(state,key){
  const remaining=(state.gate.admit()?.cutoff??0)-Date.now();
  if(remaining<30_000)throw Error("short build lease");
  const child=spawn(process.execPath,[join(state.source,"node_modules/next/dist/bin/next"),"build"],{
    cwd:state.source,env:{...systemEnv,HOME:state.home,CI:"1",NODE_ENV:"production",
      NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_SUPABASE_URL:localApi,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:key},
    stdio:"ignore",timeout:Math.min(240_000,remaining-30_000),killSignal:"SIGTERM",
  });
  state.build=child;
  const result=await new Promise((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject);});
  state.build=null;
  if(result!==0||!state.gate.admit())throw Error("private standalone build");
}
async function runPilot(receipt){
  const state={phase:"admission",ingress:null,runner:null,store:null,stopStack:null,gate:null,build:null,dir:null};
  let stopping, wake;
  const aborted=new Promise(resolve=>{wake=resolve;});
  const closeIngress=()=>{
    wake();
    state.build?.kill("SIGTERM");
    if(state.ingress&&!stopping)stopping=state.ingress.stop();
  };
  let deadline;
  const handle=()=>{state.gate?.stop();closeIngress();};
  process.once("SIGINT",handle);process.once("SIGTERM",handle);
  try{
    state.gate=await openReviewedOperatorEnrollmentGate({receiptPath:receipt,cwd:repoPath,revoke:closeIngress});
    const exact=state.gate.admit();
    if(!exact)throw Error("admission");
    exactOperatorBinary(process.execPath);
    deadline=setTimeout(handle,exact.cutoff-Date.now());
    state.phase="isolated_source";
    state.dir=await mkdtemp("/tmp/depotflow-phone-operator-");
    state.source=join(state.dir,"source");state.home=join(state.dir,"home");
    await mkdir(state.source,{mode:0o700});
    await mkdir(state.home,{mode:0o700});
    state.call=makeCall(state);
    // A new empty HOME above is not an excuse to fetch. If the included
    // offline npm cache has not been staged by the operator, refuse.
    await prepArtifact(state);
    state.phase="disposable_database";
    // The local stack module exclusively owns its exact labelled stack,
    // checks loopback and config, and stops it regardless of phase.
    const {preparePilotLocalStack}=await import("./codespace-enrollment-local-stack.mjs");
    const stack=await preparePilotLocalStack({state,localDb,call:state.call});
    state.stopStack=stack.stop;
    const local=cleanStatus(await stack.status());
    state.phase="production_artifact";
    await buildArtifact(state,local.key);
    state.phase="signed_scope";
    const {createClient}=await import(join(state.source,"node_modules/@supabase/supabase-js/dist/index.mjs"));
    const admin=createClient(localApi,local.admin,{auth:{persistSession:false,autoRefreshToken:false}});
    const email="android-"+randomUUID()+"@example.test";
    const password=shortSecret()+"!aB1", depot=randomUUID(), ticket=shortSecret();
    const psql=async(command)=>state.call("psql",[localDb,...sqlSettings,"-c",command]);
    const signup=await psql("select enabled from private.business_auth_signup_gate where singleton");
    if(!/^[tf]$/.test(signup))throw Error("isolated Auth");
    let owner;
    await psql("update private.business_auth_signup_gate set enabled=true where singleton");
    try{
      const fresh=await admin.auth.admin.createUser({email,password,email_confirm:true});
      owner=fresh.data.user?.id;
      if(fresh.error||!/^[0-9a-f-]{36}$/.test(owner??""))throw Error("synthetic owner");
    }finally{
      await psql("update private.business_auth_signup_gate set enabled="+(signup==="t"?"true":"false")+" where singleton");
    }
    await psql("begin; insert into private.businesses(id,status) values ("+quote(depot)+",'active'); "+
      "insert into private.business_memberships(business_id,user_id,member_kind,status) values ("+
      [depot,owner,"owner","active"].map(quote).join(",")+"); "+
      "insert into public.business_profiles(business_id,name,address,phone) values ("+
      [depot,"Test depot","Disposable Android phone pilot","08000000099"].map(quote).join(",")+"); "+
      "update private.business_selection_gate set enabled=true where singleton; commit;");
    const privateStore=await import(join(state.source,"scripts/fixtures/phone-enrollment-store-pg.mjs"));
    state.store=await privateStore.stageOperatorEnrollmentStore({ownerId:owner,depotId:depot,ticket,lease:state.gate});
    state.phase="isolated_app";
    process.chdir(state.source);
    const container=await import(join(state.source,"scripts/fixtures/private-phone-container-ci.mjs"));
    state.runner=await container.startPackagedOperatorPhoneApp({scopeEnv:state.store.env,depot,key:local.key,parent:state.dir,lease:state.gate});
    void state.runner.relay.closed.then(handle);
    state.phase="private_ingress";
    const {startOperatorPrivatePhoneIngress}=await import(join(state.source,"scripts/fixtures/private-phone-pilot-ingress.mjs"));
    state.ingress=await startOperatorPrivatePhoneIngress({
      lease:state.gate,scope:{email,owner,depot,relay:state.runner.relay,key:local.key},
    });
    if(!state.gate.admit())throw Error("post-start lease");
    const denied=await fetch("http://127.0.0.1:3167/businesses/"+depot,{headers:{Host:new URL(exact.origin).host},
      redirect:"error",signal:AbortSignal.timeout(2500)});
    if(denied.status!==404)throw Error("anonymous depot ingress");
    const smoke=await fetch("http://127.0.0.1:3167/pilot-sign-in",{headers:{Host:new URL(exact.origin).host},
      redirect:"error",signal:AbortSignal.timeout(2500)});
    if(!smoke.ok||!(await smoke.text()).includes("Test depot sign-in")||!state.gate.admit())
      throw Error("local signed gateway preflight");
    // Local supervisor-only handoff. Do not print/upload credentials.
    await writeFile(join(state.dir,"one-device.json"),JSON.stringify({email,password,ticket,expiresAt:exact.cutoff}),
      {flag:"wx",mode:0o600});
    process.stdout.write("DEPOTFLOW_PRIVATE_ENROLLMENT_STAGED\n");
    await aborted;
  }catch{process.stderr.write("DEPOTFLOW_PRIVATE_ENROLLMENT_FAILED phase="+state.phase+"\n");process.exitCode=1;}
  finally{
    clearTimeout(deadline);state.gate?.stop();closeIngress();
    const cleanup=async task=>{try{await task?.();}catch{process.exitCode=1;}};
    await cleanup(()=>stopping);
    await cleanup(()=>state.store?.revoke());
    await cleanup(()=>state.runner?.stop());
    await cleanup(()=>state.store?.restore());
    process.chdir(repoPath);
    await cleanup(state.stopStack);
    if(state.dir)await cleanup(()=>rm(state.dir,{recursive:true,force:true}));
    process.removeListener("SIGINT",handle);process.removeListener("SIGTERM",handle);
  }
}

try{await runPilot(boundedArgs());}catch{process.stderr.write("DEPOTFLOW_PRIVATE_ENROLLMENT_REFUSED\n");process.exitCode=1;}
