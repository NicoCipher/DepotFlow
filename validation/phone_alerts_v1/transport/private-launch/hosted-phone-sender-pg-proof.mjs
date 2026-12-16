// Hosted #451-only. Uses the same disposable PG17 proof as the launch stack.
// No Auth/Kong/service device, application caller, package install or network transport.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { cachedImages } from "./cached-supabase-engine.mjs";
import { verifyHostedPg17ReadonlyFit } from "./hosted-pg17-readonly-fit.mjs";
import { makePrivatePilotVapid,privateOnceFixtureSql,privateOneShotSender } from "./private-phone-one-shot-sender.mjs";

const s="phone_enrollment_stage", out=s+".pilot_single_send", app="phone_native_proof_app";
const origin="https://synthetic-3167.app.github.dev", subject="mailto:synthetic@example.test", contactMode="public-project-mail-v1";
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const digest=x=>createHash("sha256").update(x).digest("hex");
const failure=phase=>Error("PRIVATE_PG_SENDER_PROOF phase="+phase);
const psql=(exec,sql,user="supabase_admin")=>exec(["psql","-XAtqw","-v","ON_ERROR_STOP=1",
  "-h",user==="supabase_admin"?"/var/run/postgresql":"127.0.0.1","-p","5432","-U",user,"-d","postgres","-c",sql]);
const scopeOK=e=>e.GITHUB_ACTIONS==="true"&&e.RUNNER_ENVIRONMENT==="github-hosted"&&
  e.GITHUB_EVENT_NAME==="pull_request"&&e.GITHUB_REPOSITORY==="NicoCipher/DepotFlow"&&
  e.GITHUB_REF==="refs/pull/451/merge"&&e.GITHUB_HEAD_REF==="review/private-phone-operator-enrollment-runtime-20261215"&&
  e.CODESPACES!=="true"&&e.DEPOTFLOW_KONG_DRAFT_EVENT==="true"&&
  e.DEPOTFLOW_SETUP_STACK_SMOKE==="DISPOSABLE_HOSTED_RUNNER_ONLY"&&
  e.DEPOTFLOW_PG17_SYNTHETIC_CHILDREN==="REVIEWED_ISOLATED_CHILDREN"&&
  e.DEPOTFLOW_PG17_SENDER_PROOF==="REVIEWED_PG17_SINGLE_CLAIM_ONLY";
const dirOK=dir=>/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8}$/u.test(dir??"");

function sealedFixture(scope){
  const key=randomBytes(32), iv=randomBytes(12);
  const p256dh=scope.vapid.publicKey;
  const endpoint="https://fcm.googleapis.com/fcm/send/fixture_"+randomBytes(18).toString("hex");
  const fixture={endpoint,p256dh,auth:randomBytes(16).toString("base64url")};
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(JSON.stringify([scope.deployment,scope.ownerId,scope.depotId,scope.deviceId])));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(fixture),"utf8"),cipher.final()]);
  const sealed=Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString("base64url");
  return {sealKey:key.toString("base64url"),sealed,endpointHash:digest(endpoint)};
}

async function init(exec,selfSource,syntheticPassword){
  if(typeof syntheticPassword!=="string"||!/^[-_A-Za-z0-9]{32}$/u.test(syntheticPassword))throw failure("bootstrap");
  const db=sql=>psql(exec,sql);
  await db("create schema if not exists private; "+
    "create table private.businesses(id uuid primary key,status text not null,legacy_singleton boolean); "+
    "create table private.business_memberships(business_id uuid not null references private.businesses(id), "+
    "user_id uuid not null references auth.users(id),status text not null,member_kind text not null, "+
    "primary key(business_id,user_id)); create role "+app+" login nosuperuser noinherit password "+quote(syntheticPassword));
  await db(await selfSource());
  await db(privateOnceFixtureSql);
  await db("grant usage on schema "+s+" to "+app+"; "+
    "grant execute on function "+s+".change(text,uuid,uuid,uuid,text,integer,integer,boolean,text,text) to "+app);
  const result=await db("select bool_and(not has_table_privilege(role_name::name,'"+out+"','SELECT,INSERT,UPDATE,DELETE')) "+
    "from unnest(array["+[app,"anon","authenticated","service_role"].map(quote).join(",")+"]) as roles(role_name)");
  assert.equal(result,"t");
  assert.equal(await psql(exec,"select session_user",app),app);
  const denied=sql=>psql(exec,"do $$ begin "+sql+
    "; raise exception 'operation unexpectedly admitted'; exception when insufficient_privilege then null; end $$",app);
  await denied("perform work_id from "+out);
  await denied("update "+out+" set consumed_at=clock_timestamp()");
}

async function newScope(db){
  const scope={pinId:randomUUID(),ownerId:randomUUID(),depotId:randomUUID(),deviceId:randomUUID(),
    deployment:"fixture_"+randomBytes(12).toString("hex"),origin,vapid:await makePrivatePilotVapid(subject,contactMode)};
  const cutoff=Date.now()+90_000, stamp=quote(new Date(cutoff).toISOString())+"::timestamptz";
  const {sealKey,sealed,endpointHash}=sealedFixture(scope), proofHash=digest(randomBytes(32));
  await db("insert into auth.users(id) values("+quote(scope.ownerId)+"); "+
    "insert into private.businesses(id,status) values("+quote(scope.depotId)+",'active'); "+
    "insert into private.business_memberships(business_id,user_id,status,member_kind) values("+
    [scope.depotId,scope.ownerId,"active","owner"].map(quote).join(",")+"); "+
    "insert into "+s+".preview_pin values("+[scope.pinId,scope.deployment,app,origin,scope.vapid.publicKey].map(quote).join(",")+
    ",1,true,"+stamp+"); insert into "+s+".device_consent(pin_id,owner_id,depot_id,device_id,proof_hash,revision,enabled,endpoint_hash,sealed_subscription) values("+
    [scope.pinId,scope.ownerId,scope.depotId,scope.deviceId,proofHash].map(quote).join(",")+",3,true,"+
    quote(endpointHash)+","+quote(sealed)+")");
  return {scope,sealKey,cutoff,proofHash};
}

async function observe(db,name,selector){
  const limit=Date.now()+1600;
  while(Date.now()<limit){
    if(await db("select count(*) from pg_stat_activity where application_name="+quote(name)+" and "+selector)==="1")return true;
    await delay(35);
  }
  return false;
}

async function compete(db,query,workId){
  // Apply the exact real claim twice in independently launched psql sessions.
  const a="df_claim_winner", b="df_claim_waiter";
  let waiting;
  const first=db("begin; set local application_name="+quote(a)+"; "+query+"; select pg_sleep(2.6); commit");
  first.catch(()=>{});
  try{
    assert.equal(await observe(db,a,"wait_event='PgSleep'"),true,"winner's open transaction must be visible");
    const second=db("set application_name="+quote(b)+"; "+query);
    waiting=second;
    second.catch(()=>{});
    assert.equal(await observe(db,b,"wait_event_type='Lock'"),true,"contender must block on native row lock");
    const [one,two]=await Promise.all([first,second]);
    assert.equal(one,workId);
    assert.equal(two,"");
    return one;
  }finally{await Promise.allSettled([first,...(waiting?[waiting]:[])]);}
}

async function exercise(exec,scenario){
  const db=sql=>psql(exec,sql), {scope,sealKey,cutoff,proofHash}=await newScope(db);
  let calls=0,claims=0,reads=0,observedArm=false;
  const workId=randomUUID();
  const workState=()=>db("select concat_ws(',',count(*),count(consumed_at)) from "+out+" where pin_id="+quote(scope.pinId));
  const run=privateOneShotSender({scope,sealKey,vapid:scope.vapid,reviewedContact:subject,contactMode,
    lease:{admit:()=>({origin,cutoff})},nextId:()=>workId,authorizeOne:()=>true,
    async sql(q){
      if(!q.startsWith("with pin as materialized"))return db(q);
      claims++;
      if(scenario==="compete")return compete(db,q,workId);
      const result=await db(q);
      if(scenario==="uncertain"){
        assert.equal(result,workId); // commit occurred; withhold the actual reply from the adapter.
        throw failure("lost-commit-reply");
      }
      return result;
    },
    request(){calls++;return {status:"accepted"};}, // No HTTP available or imported even for the positive control.
    createTransport({readPending,consumeIfCurrent,request,loadVapid}){
      return async id=>{
        const read=await readPending(id);
        assert.equal(read?.workId,workId);
        assert.equal((await loadVapid()).publicKey,scope.vapid.publicKey);
        reads++;
        observedArm=await workState()==="1,0";
        if(scenario==="off"){
          // Use the same checked-in SECURITY DEFINER mutation as a separate restricted app login.
          const off=await psql(exec,"select "+s+".change("+[scope.deployment,scope.ownerId,scope.depotId,scope.deviceId,proofHash].map(quote).join(",")+
            ",1,3,false,null,null)",app);
          assert.equal(off,"off");
        }
        if(scenario==="stale")await db("update "+s+".preview_pin set revision=revision+1 where id="+quote(scope.pinId));
        let proceed;
        try{proceed=await consumeIfCurrent(read);}catch{
          if(scenario!=="uncertain")throw failure("unexpected-claim-error");
          return {status:"uncertain-claim"};
        }
        return proceed?request():{status:"held"};
      };
    }});
  const result=await run();
  assert.equal(reads,1);assert.equal(claims,1);assert.equal(observedArm,true);
  assert.equal(result.status,scenario==="compete"?"accepted":scenario==="uncertain"?"uncertain-claim":"held");
  assert.equal(calls,scenario==="compete"?1:0);
  assert.equal(await workState(),scenario==="compete"||scenario==="uncertain"?"1,1":"1,0");
  assert.equal((await run()).status,"held");
  if(scenario==="off")
    assert.equal(await db("select (not enabled and sealed_subscription is null)::text from "+s+".device_consent where pin_id="+quote(scope.pinId)),"true");
}

export async function proveNativePhoneSender({dir,env,docker,pgFit=verifyHostedPg17ReadonlyFit,
  selfSource=async()=>readFile(new URL("../private-enrollment-store.sql",import.meta.url),"utf8")}){
  if(!scopeOK(env)||!dirOK(dir)||typeof docker!=="function")throw failure("scope");
  const pin=cachedImages.find(x=>x.tag==="public.ecr.aws/supabase/postgres:17.11.0.002");
  const image=JSON.parse(await docker(["image","inspect","--format","{{json .}}",pin.ref],7_000));
  if(!/^sha256:[a-f0-9]{64}$/u.test(image?.Id??"")||!image.RepoDigests?.includes(pin.ref)||
    !image.RepoTags?.includes(pin.tag)||image.Os!=="linux"||image.Architecture!=="amd64")throw failure("cache");
  await pgFit({dir,image,call:(program,args,{timeout=6_000}={})=>{
    if(program!=="docker")throw failure("command");
    return docker(args,timeout);
  },async onReady({exec,syntheticPassword}){
    let phase="grants";
    try{
      await init(exec,selfSource,syntheticPassword);
      for(const scenario of ["compete","off","stale","uncertain"]){phase=scenario;await exercise(exec,scenario);}
    }catch(e){
      console.error("PRIVATE_PG_SENDER_PROOF failed="+phase);
      throw failure(phase);
    }
  }});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const env=process.env, dir=process.argv[2], run=promisify(execFile);
  try{
    if(process.argv.length!==3||!scopeOK(env)||!dirOK(dir)||!/^[a-f0-9]{40}$/u.test(env.GITHUB_SHA??""))throw failure("scope");
    const safe={PATH:"/usr/bin:/bin",LC_ALL:"C",HOME:join(dir,"home"),CI:"1"};
    const current=(await run("/usr/bin/git",["rev-parse","HEAD"],{timeout:4000,encoding:"utf8",env:safe})).stdout.trim();
    if(current!==env.GITHUB_SHA)throw failure("scope");
    const docker=async(args,timeout)=>(await run("/usr/bin/docker",args,{cwd:dir,timeout,encoding:"utf8",maxBuffer:500*1024,
      env:{...safe,DOCKER_HOST:"unix:///var/run/docker.sock",DOCKER_CONFIG:join(dir,"home")}})).stdout.trim();
    await proveNativePhoneSender({dir,env,docker});
    console.log("PASS: PostgreSQL-only restricted app role denied; native lock admitted one exact claim; opt-out, stale authority and lost commit reply made zero provider calls; fixture removed.");
  }catch{
    console.error("PRIVATE_PG_SENDER_PROOF failed");
    process.exitCode=1;
  }
}
