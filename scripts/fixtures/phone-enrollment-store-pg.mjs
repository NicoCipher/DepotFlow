// Disposable PostgreSQL only. This is not a production workload verifier.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createCipheriv, createECDH, createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { exactOperatorProgram } from "../../validation/phone_alerts_v1/transport/private-launch/trusted-private-program.mjs";
import { makePrivatePilotVapid,privateOnceFixtureSql,privateOneShotSender } from "../../validation/phone_alerts_v1/transport/private-launch/private-phone-one-shot-sender.mjs";

const api="http://127.0.0.1:54321", db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const schema="phone_enrollment_stage";
const resolveSig=schema+".resolve(text,uuid,uuid,text)";
const bindingSig=schema+".binding_scope(text,uuid,uuid)", bindSig=schema+".bind_device(text,uuid,uuid,integer,text,text)";
const changeSig=schema+".change(text,uuid,uuid,uuid,text,integer,integer,boolean,text,text)";
const digest=value=>createHash("sha256").update(value).digest("hex");
const quote=value=>value==null?"null":"'"+String(value).replaceAll("'","''")+"'";
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function guard(runtime=false){
  return process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted"&&
    process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE==="I_VERIFY_SYNTHETIC_WRITES_ONLY"&&
    process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
    process.env.API_URL===api&&process.env.NEXT_PUBLIC_SUPABASE_URL===api&&
    (runtime?process.env.DEPOTFLOW_TEST_PHONE_PRIVATE_DB==="127.0.0.1:54322"||process.env.DB_URL===db:
      process.env.DB_URL===db);
}
function psql(sql,role,pass,assertScoped=guard,bin="psql"){
  if(!assertScoped(Boolean(role)))throw Error("Disposable store scope refused");
  const target=role?["-h","127.0.0.1","-p","54322","-d","postgres","-U",role]:[db];
  try{
    return execFileSync(bin,[...target,"-XAtq","-v","ON_ERROR_STOP=1"],{
      input:"\\set VERBOSITY sqlstate\n"+(sql.endsWith(";")?sql+"\n":sql+";\n"),
      encoding:"utf8",timeout:6000,stdio:["pipe","pipe","pipe"],
      env:{PATH:process.env.PATH,PGCONNECT_TIMEOUT:"3",...(role?{PGPASSWORD:pass}:{})},
    }).trim();
  }catch(error){
    const state=String(error?.stderr??"").match(/^ERROR:\s+([0-9A-Z]{5})\b/m)?.[1];
    throw Error("Scoped disposable store operation refused"+(state?" ["+state+"]":""));
  }
}
function changeSql(deployment,scope,deviceProof,enable,endpointHash,sealed){
  return "select "+schema+".change("+[
    deployment,scope.ownerId,scope.depotId,scope.deviceId,digest(deviceProof),
    scope.pinRevision,scope.revision,enable,endpointHash,sealed,
  ].map(quote).join(",")+")";
}
function resolveSql(deployment,ownerId,depotId,deviceProof){
  return "select "+schema+".resolve("+[deployment,ownerId,depotId??null,digest(deviceProof)].map(quote).join(",")+")";
}

function bindingSql(deployment,{ownerId,depotId}){
  return "select "+schema+".binding_scope("+[deployment,ownerId,depotId].map(quote).join(",")+")";
}
function bindSql(deployment,scope,ticket,proof){
  return "select "+schema+".bind_device("+[
    deployment,scope.ownerId,scope.depotId,scope.pinRevision,digest(ticket),digest(proof),
  ].map(quote).join(",")+")";
}

export function disposablePostgresEnrollment(){
  if(!guard(true)||(process.env.NODE_ENV!=="development"&&
    process.env.DEPOTFLOW_PHONE_INGRESS_PROOF!=="I_VERIFY_DISPOSABLE_3167_GATE"))return null;
  return enrollmentAdapter(guard);
}

// Imported by the staged, reviewed standalone artifact only. The normal
// application module remains null; an env value alone cannot enable it.
export function stagedOperatorEnrollment(){
  const origin=process.env.DEPOTFLOW_OPERATOR_PHONE_ORIGIN;
  const check=()=>process.pid!==1&&process.getuid?.()===65534&&process.env.GITHUB_ACTIONS===undefined&&
    process.env.API_URL===api&&process.env.NEXT_PUBLIC_SUPABASE_URL===api&&
    process.env.DEPOTFLOW_TEST_PHONE_PRIVATE_DB==="127.0.0.1:54322"&&
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(origin??"");
  if(!check())return null;
  return enrollmentAdapter(check,origin);
}

function enrollmentAdapter(assertScoped,operatorOrigin){
  const { DEPOTFLOW_TEST_PHONE_DB_LOGIN:login,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:password,
    DEPOTFLOW_TEST_PHONE_PIN:deployment,DEPOTFLOW_TEST_PHONE_SEAL_KEY:sealKey }=process.env;
  if(!/^df_enroll_[0-9a-f]{12}$/.test(login??"")||!/^[A-Za-z0-9_-]{43}$/.test(password??"")||
    !/^fixture_[0-9a-f]{24}$/.test(deployment??"")||!/^[A-Za-z0-9_-]{43}$/.test(sealKey??""))return null;
  const call=sql=>psql(sql,login,password,assertScoped,operatorOrigin?"/runtime/psql":"psql");
  const resolveExact=result=>{
    const scope=result?JSON.parse(result):null;
    return scope&&(!operatorOrigin||scope.origin===operatorOrigin)?scope:null;
  };
  return {
    async resolveBinding(scope){
      const result=call(bindingSql(deployment,scope));
      return resolveExact(result);
    },
    async bindDevice({scope,ticket,deviceProof}){
      if(operatorOrigin&&scope?.origin!==operatorOrigin)return false;
      return call(bindSql(deployment,scope,ticket,deviceProof))==="t";
    },
    async resolve({ownerId,depotId,deviceProof}){
      const result=call(resolveSql(deployment,ownerId,depotId,deviceProof));
      return resolveExact(result);
    },
    async mutate({scope,deviceProof,subscription}){
      if(operatorOrigin&&scope?.origin!==operatorOrigin)return "held";
      let sealed=null, endpointHash=null;
      if(subscription){
        endpointHash=digest(subscription.endpoint);
        const iv=randomBytes(12);
        const cipher=createCipheriv("aes-256-gcm",Buffer.from(sealKey,"base64url"),iv);
        cipher.setAAD(Buffer.from(JSON.stringify([deployment,scope.ownerId,scope.depotId,scope.deviceId])));
        const encrypted=Buffer.concat([cipher.update(JSON.stringify(subscription),"utf8"),cipher.final()]);
        sealed=Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64url");
      }
      const result=call(changeSql(deployment,scope,deviceProof,Boolean(subscription),endpointHash,sealed));
      return result==="on"||result==="off"?result:"held";
    },
  };
}

export async function stageDisposableEnrollmentStore(ownerId,depotId,ticket,origin="http://127.0.0.1:3000"){
  assert.ok(guard());
  assert.ok(["http://127.0.0.1:3000","http://127.0.0.1:3167"].includes(origin));
  assert.equal(depotId,"a7300000-0000-4000-9000-000000000001");
  return stageStore({ownerId,depotId,ticket,origin,until:Date.now()+12*60_000,checkScope:guard});
}

export async function stageOperatorEnrollmentStore({ownerId,depotId,ticket,lease,oneShot}){
  const exact=lease.admit();
  if(!exact||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(exact.origin))throw Error("Exact operator enrollment origin refused");
  const checkScope=()=>lease.admit()?.origin===exact.origin;
  if(oneShot!==undefined&&(oneShot?.mode!=="REVIEWED_PRIVATE_ANDROID_ONE_SHOT"||
    ![oneShot.authorizeOne,oneShot.createTransport,oneShot.request].every(x=>typeof x==="function")))
    throw Error("Private operator sender refused");
  return stageStore({ownerId,depotId,ticket,origin:exact.origin,until:exact.cutoff,checkScope,operator:true,
    oneShot:oneShot&&Object.freeze({...oneShot,lease})});
}

async function stageStore({ownerId,depotId,ticket,origin,until,checkScope,operator=false,oneShot}){
  assert.match(ownerId,uuid);
  assert.match(depotId,uuid);
  assert.match(ticket,/^[A-Za-z0-9_-]{43}$/);
  const bin=operator?exactOperatorProgram("psql"):"psql";
  const sql=(text,role,pass)=>psql(text,role,pass,checkScope,bin);
  // Rollback uses the already established administrator endpoint, never a caller-selected target.
  const clean=(text)=>psql(text,undefined,undefined,()=>true,bin);
  const expiry=quote(new Date(until).toISOString())+"::timestamptz";
  const suffix=randomBytes(6).toString("hex");
  const login="df_enroll_"+suffix, deniedLogin="df_other_"+suffix;
  const password=randomBytes(32).toString("base64url"), deniedPassword=randomBytes(32).toString("base64url");
  const deployment="fixture_"+randomBytes(12).toString("hex");
  const sealKey=randomBytes(32).toString("base64url");
  const vapid=oneShot?await makePrivatePilotVapid(oneShot.reviewedContact,oneShot.contactMode):null;
  const publicKey=vapid?.publicKey??(()=>{
    const curve=createECDH("prime256v1");
    curve.generateKeys();
    const point=curve.getPublicKey();
    assert.equal(point.length,65);
    return point.toString("base64url");
  })();
  const pin=randomUUID(), deviceId=randomUUID(), token=randomBytes(32).toString("base64url");
  const dropped=()=>clean("drop schema if exists "+schema+" cascade; drop role if exists "+login+","+deniedLogin);
  assert.equal(sql("select to_regnamespace("+quote(schema)+") is null"),"t");
  const candidate=await readFile(new URL("../../validation/phone_alerts_v1/transport/private-enrollment-store.sql",import.meta.url),"utf8");
  sql(candidate);
  try{
    if(oneShot)sql(privateOnceFixtureSql);
    // These disposable grants are intentionally not part of the candidate.
    sql("begin; create role "+login+" login password "+quote(password)+" nosuperuser noinherit; "+
      "create role "+deniedLogin+" login password "+quote(deniedPassword)+" nosuperuser noinherit; "+
      "grant usage on schema "+schema+" to "+login+","+deniedLogin+"; "+
       "grant execute on function "+[resolveSig,changeSig,bindingSig,bindSig].join(",")+" to "+login+","+deniedLogin+"; "+
      "insert into "+schema+".preview_pin(id,deployment,execution_login,origin,application_server_key,revision,enabled,expires_at) values ("+
      [pin,deployment,login,origin,publicKey,1,true].map(quote).join(",")+","+expiry+"); "+
      "insert into "+schema+".device_consent(pin_id,owner_id,depot_id,device_id,ticket_hash,ticket_expires_at) values ("+
      [pin,ownerId,depotId,deviceId,digest(ticket)].map(quote).join(",")+","+expiry+"); commit");
    if(operator)return {
      ...(oneShot?{sendOnePrivateAlert:privateOneShotSender({sql,lease:oneShot.lease,
        scope:{deployment,origin,pinId:pin,ownerId,depotId,deviceId},sealKey,vapid,
        reviewedContact:oneShot.reviewedContact,contactMode:oneShot.contactMode,createTransport:oneShot.createTransport,request:oneShot.request,
        authorizeOne:oneShot.authorizeOne})}:{}),
      env:{DEPOTFLOW_TEST_PHONE_DB_LOGIN:login,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:password,
        DEPOTFLOW_TEST_PHONE_PIN:deployment,DEPOTFLOW_TEST_PHONE_SEAL_KEY:sealKey},
      revoke(){return clean("update "+schema+".preview_pin set enabled=false,revision=revision+1 where id="+quote(pin));},
      restore:dropped,
    };
    const check=p=>sql(p,login,password);
    const other=p=>sql(p,deniedLogin,deniedPassword);
    const identify=resolveSql(deployment,ownerId,depotId,token);
    const scope={ownerId,depotId,deviceId,pinRevision:1,revision:1};
    assert.ok(check(bindingSql(deployment,scope)));
    assert.equal(other(bindingSql(deployment,scope)),"");
    assert.equal(other(bindSql(deployment,scope,ticket,token)),"f");
    assert.equal(check(bindSql(deployment,{...scope,pinRevision:2},ticket,token)),"f");
    assert.equal(check(bindSql(deployment,{...scope,depotId:randomUUID()},ticket,token)),"f");
    assert.equal(check(bindSql(deployment,{...scope,ownerId:randomUUID()},ticket,token)),"f");
    assert.equal(check(bindSql(deployment,scope,randomBytes(32).toString("base64url"),token)),"f");
    // Independent fixture operator moves only this ticket's deadline; the
    // restricted, separately logged-in writer must refuse the expired ticket.
    sql("update "+schema+".device_consent set ticket_expires_at=clock_timestamp()-interval '1 second' where pin_id="+quote(pin));
    assert.equal(check(bindingSql(deployment,scope)),"");
    assert.equal(check(bindSql(deployment,scope,ticket,token)),"f");
    sql("update "+schema+".device_consent c set ticket_expires_at=p.expires_at from "+
      schema+".preview_pin p where c.pin_id=p.id and p.id="+quote(pin));
    assert.equal(check(identify),"");
    assert.throws(()=>sql("select 'A' ~ '^[A-Za-z0-9_-]{44,4096}$'"),/\[2201B\]/);
    const rolledBack=check("begin; "+bindSql(deployment,scope,ticket,token)+"; "+
      changeSql(deployment,scope,token,true,digest("fixture-rollback-check"),"A".repeat(72))+"; rollback");
    assert.equal(rolledBack,"t\non");
    assert.equal(other(identify),"");
    assert.equal(check(resolveSql("fixture_wrong_deployment",ownerId,depotId,token)),"");
    assert.equal(check(resolveSql(deployment,ownerId,randomUUID(),token)),"");
    assert.equal(check(resolveSql(deployment,randomUUID(),depotId,token)),"");
    assert.equal(check(resolveSql(deployment,ownerId,depotId,randomBytes(32).toString("base64url"))),"");
    assert.throws(()=>check("select 1 from "+schema+".device_consent"),/operation refused/);
    assert.throws(()=>check("select 1 from "+schema+".preview_pin"),/operation refused/);
    for(const role of ["anon","authenticated","service_role"]){
      for(const signature of [resolveSig,changeSig,bindingSig,bindSig]){
        assert.equal(sql("select has_function_privilege("+[role,signature,"EXECUTE"].map(quote).join(",")+")"),"f");
      }
    }
    return {
      env:{DEPOTFLOW_TEST_PHONE_DB_LOGIN:login,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:password,
        DEPOTFLOW_TEST_PHONE_PIN:deployment,DEPOTFLOW_TEST_PHONE_SEAL_KEY:sealKey},
      state(){
        return sql("select concat_ws('|',revision,case when enabled then 'on' else 'off' end,"+
          "case when sealed_subscription is not null then 'sealed' else 'empty' end,"+
          "case when endpoint_hash is not null then 'reserved' else 'none' end) from "+
          schema+".device_consent where pin_id="+quote(pin));
      },
      bindingExpiry(){
        return JSON.parse(check(bindingSql(deployment,scope))).expiresAt;
      },
      hasPendingBinding(){
        return check(bindingSql(deployment,scope))!=="";
      },
      matchesDeviceProof(proof){
        return check(resolveSql(deployment,ownerId,depotId,proof))!=="";
      },
      rejectStaleOff(proof){
        const scope={ownerId,depotId,deviceId,pinRevision:1,revision:1};
        assert.equal(check(changeSql(deployment,scope,proof,false,null,null)),"");
        assert.equal(other(changeSql(deployment,{...scope,revision:2},proof,false,null,null)),"");
      },
      revokePin(proof){
        sql("update "+schema+".preview_pin set enabled=false, revision=revision+1 where id="+quote(pin));
        assert.equal(check(resolveSql(deployment,ownerId,depotId,proof)),"");
      },
      restore:dropped,
    };
  }catch(error){dropped();throw error;}
}
