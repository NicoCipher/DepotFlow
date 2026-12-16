import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const rid=/^[a-f0-9]{64}$/u;
const imageID=/^sha256:[a-f0-9]{64}$/u;
const secret=/^[a-zA-Z0-9_-]{32,80}$/u;
const label="org.depotflow.synthetic-login";
const nope=(phase)=>new Error("PRIVATE_LOGIN_FIT phase="+phase);
export function syntheticSpecs(auth, rest, password, jwt){
  if(!imageID.test(auth)||!imageID.test(rest)||auth===rest||!secret.test(password)||!secret.test(jwt)||password===jwt)
    throw nope("config");
  const authority="https://depotflow-kong-material.invalid:8443";
  const uri=(role)=>"postgres://"+role+":"+password+"@127.0.0.1:5432/postgres?sslmode=disable";
  return [
    [auth,"auth",[
      "GOTRUE_API_HOST=127.0.0.1","PORT=9999","GOTRUE_API_PORT=9999","API_EXTERNAL_URL="+authority,
      "GOTRUE_SITE_URL="+authority,"GOTRUE_DB_DRIVER=postgres","GOTRUE_DB_DATABASE_URL="+uri("supabase_auth_admin"),
      "GOTRUE_JWT_SECRET="+jwt,"GOTRUE_JWT_AUD=authenticated","GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated",
      "GOTRUE_JWT_EXP=120","GOTRUE_EXTERNAL_EMAIL_ENABLED=true",
      "GOTRUE_MAILER_AUTOCONFIRM=true","GOTRUE_DISABLE_SIGNUP=false"]],
    [rest,"rest",[
      "PGRST_DB_URI="+uri("authenticator"),"PGRST_DB_SCHEMAS=public","PGRST_DB_ANON_ROLE=anon",
      "PGRST_JWT_SECRET="+jwt,"PGRST_SERVER_HOST=127.0.0.1","PGRST_SERVER_PORT=3000"]],
  ];
}
export function childIsIsolated(actual,{id,anchor,image,scope,values}){
  const h=actual.HostConfig,c=actual.Config;
  return actual.Id===id&&actual.Image===image&&actual.Name==="/"+scope&&c?.Labels?.[label]===scope&&
    actual.State?.Status==="created"&&h?.NetworkMode==="container:"+anchor&&h.LogConfig?.Type==="none"&&
    Object.keys(h.PortBindings??{}).length===0&&h.Privileged===false&&(h.CapAdd??[]).length===0&&
    (h.CapDrop??[]).includes("ALL")&&h.PidMode!=="host"&&h.IpcMode!=="host"&&
    (h.Devices??[]).length===0&&actual.Mounts?.length===0&&h.ReadonlyRootfs===true&&
    h.PidsLimit===64&&h.Memory===268435456&&
    (h.SecurityOpt??[]).some(x=>x==="no-new-privileges=true"||x==="no-new-privileges")&&
    values.every(pair=>c.Env?.filter(x=>x.startsWith(pair.split("=")[0]+"=")).join("")===pair);
}

export async function runSyntheticChildren({env,docker,anchor,authImage,restImage,password,callback}){
  if(env.GITHUB_ACTIONS!=="true"||env.RUNNER_ENVIRONMENT!=="github-hosted"||
    env.GITHUB_EVENT_NAME!=="pull_request"||env.GITHUB_REPOSITORY!=="NicoCipher/DepotFlow"||
    env.GITHUB_REF!=="refs/pull/451/merge"||env.GITHUB_HEAD_REF!=="review/private-phone-operator-enrollment-runtime-20261215"||
    env.CODESPACES==="true"||env.DEPOTFLOW_KONG_DRAFT_EVENT!=="true"||
    env.DEPOTFLOW_SETUP_STACK_SMOKE!=="DISPOSABLE_HOSTED_RUNNER_ONLY"||
    env.DEPOTFLOW_KONG_AUTH_REST!=="REVIEWED_SHARED_LOOPBACK_ONLY"||!rid.test(anchor))
    throw nope("scope");
  const metadata=async(id)=>JSON.parse(await docker(["inspect","--format","{{json .}}",id],5_000));
  const verifyAnchor=async()=>{
    const a=await metadata(anchor), h=a.HostConfig;
    if(a.Id!==anchor||a.State?.Status!=="running"||h?.NetworkMode!=="none"||
      Object.keys(h.PortBindings??{}).length||h.LogConfig?.Type!=="none"||
      !/^depotflow-pg17-ro-[a-f0-9]{16}$/u.test(a.Config?.Labels?.["org.depotflow.pg17-fit"]===a.Name?.slice(-16)
        ?a.Name.slice(1):"")||!imageID.test(a.Image))throw nope("anchor");
  };
  const all=[];
  const cleanup=async()=>{
    let good=true;
    for(const a of all.reverse()){
      try{
        let found=await a.find();
        if(!found&&!a.id){await delay(200);found=await a.find();}
        if(found){
          const m=await metadata(found);
          if((a.id&&a.id!==found)||m.Name!=="/"+a.scope||m.Config?.Labels?.[label]!==a.scope)throw nope("identity");
          await docker(["rm","--force","--volumes",found],10_000);
        }
        if(await a.find())throw nope("cleanup");
      }catch{good=false;}
    }
    if(!good)throw nope("cleanup");
  };
  try{
    await verifyAnchor();
    for(const [image,role,values] of syntheticSpecs(authImage,restImage,password,randomBytes(36).toString("base64url"))){
      const scope="depotflow-local-"+role+"-"+randomBytes(8).toString("hex");
      const a={scope,find:async()=>{
        const ids=(await docker(["ps","-aq","--no-trunc","--filter","label="+label+"="+scope],5_000)).split("\n").filter(Boolean);
        if(ids.length>1||ids.some(x=>!rid.test(x)))throw nope("identity");
        return ids[0];
      }};
      if(await a.find())throw nope("identity");
      all.push(a);
      try{
        a.id=await docker(["create","--pull","never","--network","container:"+anchor,
          "--name",scope,"--label",label+"="+scope,"--log-driver","none","--cap-drop","ALL",
          "--security-opt","no-new-privileges=true","--no-healthcheck","--read-only",
          "--memory","256m","--pids-limit","64",...values.flatMap(x=>["--env",x]),image],12_000);
        if(!rid.test(a.id)||await a.find()!==a.id||!childIsIsolated(await metadata(a.id),{id:a.id,anchor,image,scope,values}))
          throw nope("child-config");
        await verifyAnchor();
        await docker(["start",a.id],12_000);
      }catch{throw nope(role+"-start");}
    }
    await verifyAnchor();
    await callback(anchor);
  }finally{await cleanup();}
}
