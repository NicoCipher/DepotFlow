// Disposable Kong material only. Never calls Docker or starts a service.
import { constants as F } from "node:fs";
import * as fs from "node:fs/promises";
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { basename, join } from "node:path";

const tag="public.ecr.aws/supabase/kong:2.8.1";
const ref="public.ecr.aws/supabase/kong@sha256:1b53405d8680a09d6f44494b7990bf7da2ea43f84a258c59717d4539abf09f6d";
const imageId=/^sha256:[a-f0-9]{64}$/u, containerId=/^[a-f0-9]{64}$/u;
const hostedRoot=/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8}$/u;
const paths=Object.freeze(["/home/kong/kong.yml","/home/kong/localhost.crt","/home/kong/localhost.key"]);
// SHA-256 of the exact public apps/cli/src/commands/start/templates/kong.yml.ts
// Git blob 55c7a3957a95e30e89b24b860019d850af0776b4, CLI commit 3cb948c5a70d31fbcb0fd1dcc616ee196a125cd0.
const canonicalSha="9b47efb38e47ede7632f852deff7f890437fa1e42766fae86f1dbc903d63b724";
const sha=(data)=>createHash("sha256").update(data).digest("hex");
const error=(reason)=>Error("KONG_MATERIAL_"+reason);
const privateDirectory=(stat,uid)=>stat.isDirectory()&&stat.uid===uid&&(stat.mode&0o777)===0o700;
const same=(x,y)=>x.ino===y.ino&&x.dev===y.dev;

export function kongImageMetaFailures(image){
  const failures=[];
  if(typeof image?.Id!=="string"||!imageId.test(image.Id))failures.push("id");
  if(!Array.isArray(image?.RepoDigests)||!image.RepoDigests.includes(ref))failures.push("digest");
  if(image?.Os!=="linux")failures.push("os");
  if(image?.Architecture!=="amd64")failures.push("arch");
  if(image?.Config?.User!=="kong")failures.push("user");
  // Digest-only pulls may have no convenience tag. A present tag must agree;
  // the create operation always uses the immutable local ID, never a tag.
  const tags=image?.RepoTags;
  if(tags!=null&&(!Array.isArray(tags)||tags.length>1||(tags.length===1&&tags[0]!==tag)))failures.push("tag");
  return failures;
}
export function verifyKongImageMeta(image){
  if(kongImageMetaFailures(image).length)throw error("image");
  return image.Id;
}
export function kongMaterialMountPlan({dir,image,nonce}){
  if(!hostedRoot.test(dir)||!/^[a-f0-9]{16}$/u.test(nonce))throw error("scope");
  return Object.freeze({image:verifyKongImageMeta(image),scope:"depotflow-kong-material-"+nonce,network:"none",logDriver:"none",pull:"never",
    mounts:Object.freeze(paths.map(Destination=>Object.freeze({Type:"bind",Source:join(dir,"kong-material",basename(Destination)),Destination,RW:false})))});
}

export function verifyCreatedKongReadonly(plan,{created,observed,expectedNetwork="none"}){
  if(!(expectedNetwork==="none"||/^container:[a-f0-9]{64}$/u.test(expectedNetwork))||typeof created!=="string"||!containerId.test(created)||observed?.Id!==created||observed.Image!==plan.image||
    observed.Config?.Labels?.["org.depotflow.kong-material"]!==plan.scope||observed.State?.Status!=="created"||
    observed.HostConfig?.NetworkMode!==expectedNetwork||observed.HostConfig?.LogConfig?.Type!=="none"||
    Object.keys(observed.HostConfig?.PortBindings??{}).length!==0||observed.HostConfig?.Privileged!==false||
    observed.HostConfig.PidMode==="host"||observed.HostConfig.IpcMode==="host"||
    (observed.HostConfig.CapAdd??[]).length!==0||(observed.HostConfig.Devices??[]).length!==0||
    !Array.isArray(observed.Mounts)||observed.Mounts.length!==3||
    !plan.mounts.every(want=>observed.Mounts.filter(got=>got.Type===want.Type&&got.Source===want.Source&&
      got.Destination===want.Destination&&got.RW===false).length===1))throw error("inspection");
}

export function renderCanonicalSyntheticKong(source,{syntheticChildren=false}={}){
  if(typeof syntheticChildren!=="boolean")throw error("scope");
  if(!Buffer.isBuffer(source)||source.length>16_384||sha(source)!==canonicalSha)throw error("source");
  const publicText=source.toString("utf8"),token="export const START_KONG_YML_TEMPLATE = "+String.fromCharCode(96);
  const first=publicText.indexOf(token),end=publicText.lastIndexOf(String.fromCharCode(96));
  if(first<0||end<=first||publicText.slice(end+1).trim()!==";")throw error("source");
  const [s,sr,p,a]=Array.from({length:4},()=>randomBytes(24).toString("hex"));
  const fields={GotrueId:"fixture-gotrue",RestId:"fixture-rest",RealtimeId:"fixture-realtime",
    StorageId:"fixture-storage",StudioId:"fixture-studio",PgmetaId:"fixture-meta",
    EdgeRuntimeId:"fixture-edge",LogflareId:"fixture-logs",PoolerId:"fixture-pooler",
    ApiHost:"localhost",ApiPort:54321,
    BearerToken:"$((headers.authorization ~= nil and headers.authorization:sub(1, 10) ~= 'Bearer sb_' and headers.authorization) "+
      "or (headers.apikey == '"+s+"' and 'Bearer "+sr+"') or (headers.apikey == '"+p+"' and 'Bearer "+a+"') or headers.apikey)",
    QueryToken:"$((query_params.apikey == '"+s+"' and '"+sr+"') or (query_params.apikey == '"+p+"' and '"+a+"') or query_params.apikey)"};
  let rendered=publicText.slice(first+token.length,end).replace(/\{\{\s*\.(\w+)\s*\}\}/gu,(_,field)=>{
    if(!Object.hasOwn(fields,field))throw error("source");
    return fields[field];
  });
  if(syntheticChildren){
    for(const [original,isolated] of [["url: http://fixture-gotrue:9999/", "url: http://127.0.0.1:9999/"],
                                      ["url: http://fixture-rest:3000/", "url: http://127.0.0.1:3000/"]]){
      const exactLine="    "+original+"\n";
      if(rendered.split(exactLine).length!==2)throw error("source");
      rendered=rendered.replace(exactLine,"    "+isolated+"\n");
    }
  }
  return Buffer.from(rendered);
}

const opensslConf=Buffer.from("[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=depotflow-kong-material.invalid\n[ext]\nsubjectAltName=DNS:depotflow-kong-material.invalid\n");
async function issueSyntheticPair({keyFd,certFd,config}){
  await new Promise((resolve,reject)=>{
    const child=spawn("/usr/bin/openssl",["req","-new","-x509","-newkey","ec","-pkeyopt","ec_paramgen_curve:P-256",
      "-noenc","-sha256","-days","1","-config",config,"-keyout","/proc/self/fd/3","-out","/proc/self/fd/4"],
      {env:{PATH:"/usr/bin:/bin",LC_ALL:"C"},stdio:["ignore","ignore","ignore",keyFd,certFd]});
    const timer=setTimeout(()=>{child.kill("SIGKILL");},7_000);
    child.once("error",()=>{clearTimeout(timer);reject(error("tls"));});
    child.once("close",code=>{clearTimeout(timer);code===0?resolve():reject(error("tls"));});
  });
}

export async function stageKongReadonlyMaterial({dir,image,source,env=process.env,sys=fs,uid=process.getuid(),issue=issueSyntheticPair,syntheticChildren=false}){
  if(env.GITHUB_ACTIONS!=="true"||env.RUNNER_ENVIRONMENT!=="github-hosted"||env.CODESPACES==="true"||
    env.DEPOTFLOW_SETUP_STACK_SMOKE!=="DISPOSABLE_HOSTED_RUNNER_ONLY"||
    !Number.isSafeInteger(uid)||uid<=0)throw error("scope");
  const plan=kongMaterialMountPlan({dir,image,nonce:randomBytes(8).toString("hex")});
  if(typeof syntheticChildren!=="boolean"||
    (syntheticChildren&&env.DEPOTFLOW_PG17_SYNTHETIC_CHILDREN!=="REVIEWED_ISOLATED_CHILDREN"))throw error("scope");
  const yaml=renderCanonicalSyntheticKong(source,{syntheticChildren});
  const root=await sys.lstat(dir);
  if(await sys.realpath(dir)!==dir||!privateDirectory(root,uid))throw error("scope");
  const work=join(dir,"kong-material"), opened=[], config=join(work,"openssl.fixture.cnf");
  let owned, made=false, closed=false;
  const sameWork=async()=>{
    const stat=await sys.lstat(work), parent=await sys.lstat(dir);
    if(!owned||!same(root,parent)||!privateDirectory(parent,uid)||await sys.realpath(work)!==work||
      !privateDirectory(stat,uid)||!same(owned,stat))throw error("scope");
  };
  const close=async()=>{
    if(closed||!made)return;
    closed=true;
    let failed=false;
    for(const {path,fd} of opened){
      try{
        await sameWork();
        const x=await fd.stat(),y=await sys.lstat(path);
        if(!x.isFile()||!y.isFile()||x.uid!==uid||x.nlink!==1||!same(x,y))throw error("cleanup");
        await sys.unlink(path);
      }catch{failed=true;}
      try{await fd.close();}catch{failed=true;}
    }
    try{await sameWork();await sys.rmdir(work);}catch{failed=true;}
    if(failed)throw error("cleanup");
  };
  const create=async(path)=>{
    await sameWork();
    const fd=await sys.open(path,F.O_NOFOLLOW|F.O_CREAT|F.O_EXCL|F.O_RDWR,0o600);
    opened.push({path,fd});return fd;
  };
  async function verify(path,fd,expectedSize,mode,max){
    const x=await fd.stat(),y=await sys.lstat(path);
    if(!x.isFile()||!y.isFile()||!same(x,y)||x.uid!==uid||x.nlink!==1||await sys.realpath(path)!==path||
      x.size<expectedSize||x.size>max||(x.mode&0o777)!==mode)throw error("material");
  }
  try{
    await sys.mkdir(work,{mode:0o700});made=true;owned=await sys.lstat(work);
    const [yamlPath,certPath,keyPath]=plan.mounts.map(m=>m.Source);
    const y=await create(yamlPath), c=await create(certPath), k=await create(keyPath), cfg=await create(config);
    await y.writeFile(yaml);await cfg.writeFile(opensslConf);
    const bytes=Buffer.alloc(yaml.length);
    const check=await y.read(bytes,0,bytes.length,0);
    if(check.bytesRead!==yaml.length||sha(bytes)!==sha(yaml))throw error("material");
    bytes.fill(0);yaml.fill(0);
    await verify(yamlPath,y,check.bytesRead,0o600,check.bytesRead);
    await verify(config,cfg,opensslConf.length,0o600,opensslConf.length);
    await issue({keyFd:k.fd,certFd:c.fd,config});
    await verify(certPath,c,128,0o600,16_384);await verify(keyPath,k,128,0o600,16_384);
    for(const {path,fd} of opened.slice(0,3)){await fd.chmod(0o644);await verify(path,fd,128,0o644,16_384);}
    await sameWork();
    return {plan,close};
  }catch{await close();throw error("staging");}
}
