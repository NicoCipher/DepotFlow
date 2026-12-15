// Disposable PostgreSQL only. This is not a production workload verifier.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

const api="http://127.0.0.1:54321", db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const schema="phone_enrollment_stage";
const resolveSig=schema+".resolve(text,uuid,uuid,text)";
const changeSig=schema+".change(text,uuid,uuid,uuid,text,integer,integer,boolean,text,text)";
const digest=value=>createHash("sha256").update(value).digest("hex");
const quote=value=>value==null?"null":"'"+String(value).replaceAll("'","''")+"'";
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function guard(){
  return process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted"&&
    process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE==="I_VERIFY_SYNTHETIC_WRITES_ONLY"&&
    process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
    process.env.API_URL===api&&process.env.NEXT_PUBLIC_SUPABASE_URL===api&&process.env.DB_URL===db;
}
function psql(sql,role,pass){
  if(!guard())throw Error("Disposable store scope refused");
  const target=role?["-h","127.0.0.1","-p","54322","-d","postgres","-U",role]:[db];
  try{
    return execFileSync("psql",[...target,"-XAtq","-v","ON_ERROR_STOP=1"],{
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

export function disposablePostgresEnrollment(){
  if(!guard()||process.env.NODE_ENV!=="development")return null;
  const { DEPOTFLOW_TEST_PHONE_DB_LOGIN:login,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:password,
    DEPOTFLOW_TEST_PHONE_PIN:deployment,DEPOTFLOW_TEST_PHONE_SEAL_KEY:sealKey }=process.env;
  if(!/^df_enroll_[0-9a-f]{12}$/.test(login??"")||!/^[A-Za-z0-9_-]{43}$/.test(password??"")||
    !/^fixture_[0-9a-f]{24}$/.test(deployment??"")||!/^[A-Za-z0-9_-]{43}$/.test(sealKey??""))return null;
  const call=sql=>psql(sql,login,password);
  return {
    async resolve({ownerId,depotId,deviceProof}){
      const result=call(resolveSql(deployment,ownerId,depotId,deviceProof));
      return result?JSON.parse(result):null;
    },
    async mutate({scope,deviceProof,subscription}){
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

export async function stageDisposableEnrollmentStore(ownerId,depotId,token){
  assert.ok(guard());
  assert.match(ownerId,uuid);
  assert.equal(depotId,"a7300000-0000-4000-9000-000000000001");
  const suffix=randomBytes(6).toString("hex");
  const login="df_enroll_"+suffix, deniedLogin="df_other_"+suffix;
  const password=randomBytes(32).toString("base64url"), deniedPassword=randomBytes(32).toString("base64url");
  const deployment="fixture_"+randomBytes(12).toString("hex");
  const sealKey=randomBytes(32).toString("base64url");
  const pin=randomUUID(), deviceId=randomUUID();
  const dropped=()=>psql("drop schema if exists "+schema+" cascade; drop role if exists "+login+","+deniedLogin);
  assert.equal(psql("select to_regnamespace("+quote(schema)+") is null"),"t");
  const candidate=await readFile(new URL("../../validation/phone_alerts_v1/transport/private-enrollment-store.sql",import.meta.url),"utf8");
  psql(candidate);
  try{
    // These disposable grants are intentionally not part of the candidate.
    psql("begin; create role "+login+" login password "+quote(password)+" nosuperuser noinherit; "+
      "create role "+deniedLogin+" login password "+quote(deniedPassword)+" nosuperuser noinherit; "+
      "grant usage on schema "+schema+" to "+login+","+deniedLogin+"; "+
      "grant execute on function "+resolveSig+","+changeSig+" to "+login+","+deniedLogin+"; "+
      "insert into "+schema+".preview_pin(id,deployment,execution_login,origin,application_server_key,revision,enabled,expires_at) values ("+
      [pin,deployment,login,"http://127.0.0.1:3000","B"+"A".repeat(86),1,true].map(quote).join(",")+
      ",clock_timestamp()+interval '12 minutes'); "+
      "insert into "+schema+".device_consent(pin_id,owner_id,depot_id,device_id,proof_hash) values ("+
      [pin,ownerId,depotId,deviceId,digest(token)].map(quote).join(",")+"); commit");
    const check=p=>psql(p,login,password);
    const other=p=>psql(p,deniedLogin,deniedPassword);
    const identify=resolveSql(deployment,ownerId,depotId,token);
    assert.ok(check(identify),"Assigned database login could not see its pin");
    // Reproduce the exact earlier PG hold without any subscription data:
    // PostgreSQL permits regex bounds only to 255. Length is now separate.
    assert.throws(()=>psql("select 'A' ~ '^[A-Za-z0-9_-]{44,4096}$'"),/\[2201B\]/);
    const scope={ownerId,depotId,deviceId,pinRevision:1,revision:1};
    const rolledBack=check("begin; "+changeSql(deployment,scope,token,true,
      digest("fixture-rollback-check"),"A".repeat(72))+"; rollback");
    assert.equal(rolledBack,"on","Authorized runtime login did not reach its exact write contract");
    assert.equal(other(identify),"","An unrelated execution login obtained the pinned scope");
    assert.equal(check(resolveSql("fixture_wrong_deployment",ownerId,depotId,token)),"");
    assert.equal(check(resolveSql(deployment,ownerId,randomUUID(),token)),"");
    assert.equal(check(resolveSql(deployment,randomUUID(),depotId,token)),"");
    assert.equal(check(resolveSql(deployment,ownerId,depotId,randomBytes(32).toString("base64url"))),"");
    assert.throws(()=>check("select 1 from "+schema+".device_consent"),/operation refused/);
    assert.throws(()=>check("select 1 from "+schema+".preview_pin"),/operation refused/);
    for(const role of ["anon","authenticated","service_role"]){
      for(const signature of [resolveSig,changeSig]){
        assert.equal(psql("select has_function_privilege("+[role,signature,"EXECUTE"].map(quote).join(",")+")"),"f");
      }
    }
    return {
      env:{DEPOTFLOW_TEST_PHONE_DB_LOGIN:login,DEPOTFLOW_TEST_PHONE_DB_PASSWORD:password,
        DEPOTFLOW_TEST_PHONE_PIN:deployment,DEPOTFLOW_TEST_PHONE_SEAL_KEY:sealKey},
      state(){
        return psql("select concat_ws('|',revision,case when enabled then 'on' else 'off' end,"+
          "case when sealed_subscription is not null then 'sealed' else 'empty' end,"+
          "case when endpoint_hash is not null then 'reserved' else 'none' end) from "+
          schema+".device_consent where pin_id="+quote(pin));
      },
      rejectStaleOff(){
        const scope={ownerId,depotId,deviceId,pinRevision:1,revision:1};
        assert.equal(check(changeSql(deployment,scope,token,false,null,null)),"");
        assert.equal(other(changeSql(deployment,{...scope,revision:2},token,false,null,null)),"");
      },
      revokePin(){
        psql("update "+schema+".preview_pin set enabled=false, revision=revision+1 where id="+quote(pin));
        assert.equal(check(identify),"");
      },
      restore:dropped,
    };
  }catch(error){dropped();throw error;}
}
