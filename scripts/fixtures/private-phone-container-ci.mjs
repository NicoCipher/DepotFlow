// One ephemeral packaged App atop the existing disposable signed stack.
// No registry, image pulls, host mounts, Docker socket in the child or ports.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readSync, closeSync, readlinkSync, realpathSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { buildDisposablePhoneArtifact } from "./private-phone-pilot-app.mjs";
import { exactOperatorProgram,exactOperatorBinary,localOperatorDockerEnv } from "../../validation/phone_alerts_v1/transport/private-launch/trusted-private-program.mjs";
import { startDisposablePrivatePhoneRelay,startOperatorPrivatePhoneRelay } from "./private-phone-app-relay.mjs";

const project="depotflow-business-browser-ci", api="http://127.0.0.1:54321";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const hash=/^[a-f0-9]{64}$/;
const imageRef=/^sha256:[a-f0-9]{64}$/;
const hostLib=/^\/(?:lib(?:64)?|usr\/lib(?:64)?)\//;

function command(program,args,timeout=8000,env=process.env){
  try{return execFileSync(program,args,{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout,maxBuffer:65536,env}).trim();}
  catch{throw Error("Disposable launcher command refused");}
}
const exec=promisify(execFile);
async function slow(program,args,ms,lease,env){
  if(!lease)return command(program,args,ms);
  const cutoff=lease.admit()?.cutoff??0;
  if(cutoff<=Date.now())throw Error("Private operator lease closed");
  try{return (await exec(program,args,{encoding:"utf8",timeout:Math.min(ms,cutoff-Date.now()),maxBuffer:65536,env})).stdout.trim();}
  catch{throw Error("Disposable launcher command refused");}
}
function projectContainer(kind,project,docker){
  const [id,label]=docker(["inspect","--type","container","--format",
    '{{.Id}} {{index .Config.Labels "com.supabase.cli.project"}}',"supabase_"+kind+"_"+project]).split(" ");
  assert.ok(hash.test(id)&&label===project);
  return id;
}
function elf(path){
  const fd=openSync(path,"r"), bytes=Buffer.alloc(4);
  try{return readSync(fd,bytes)===4&&bytes.toString("hex")==="7f454c46";}finally{closeSync(fd);}
}
function pgBinary(){
  const candidates=readdirSync("/usr/lib/postgresql").filter(v=>/^\d{1,2}$/.test(v)).sort((a,b)=>Number(b)-Number(a));
  for(const version of candidates){
    const p="/usr/lib/postgresql/"+version+"/bin/psql";
    if(existsSync(p)&&elf(p))return p;
  }
  throw Error("Pinned fixture runner native psql executable unavailable");
}
function pack(root,operator,env){
  const artifact=join(process.cwd(),".next","standalone");
  assert.ok(existsSync(join(artifact,"server.js")));
  const app=join(root,"app");
  cpSync(artifact,app,{recursive:true,verbatimSymlinks:true});
  cpSync(join(process.cwd(),".next","static"),join(app,".next","static"),{recursive:true,verbatimSymlinks:true});
  if(existsSync(join(process.cwd(),"public")))
    cpSync(join(process.cwd(),"public"),join(app,"public"),{recursive:true,verbatimSymlinks:true});
  const libs=new Set();
  function trace(path){
    assert.ok(elf(path));
    const text=command("/usr/bin/ldd",[path],8000,env);
    assert.ok(!/not found/.test(text));
    for(const line of text.split("\n")){
      const linked=line.match(/(?:=>\s+|^\s*)(\/[^()\s]+)\s+\(/)?.[1];
      if(!linked)continue;
      if(hostLib.test(linked))libs.add(linked);
      else if(!linked.startsWith(app+"/"))throw Error("Unscoped native dependency in disposable artifact");
    }
  }
  function check(dir){
    for(const name of readdirSync(dir)){
      const path=join(dir,name), stat=lstatSync(path);
      if(stat.isSymbolicLink()){
        const dest=readlinkSync(path);
        if(dest.startsWith("/")||!resolve(dirname(path),dest).startsWith(app+"/"))
          throw Error("Unsafe disposable app artifact symlink");
      }else if(stat.isDirectory())check(path);
      else if(!stat.isFile())throw Error("Unsafe disposable App artifact type");
      else if(name.endsWith(".node"))trace(path);
    }
  }
  check(app);
  const node=operator?exactOperatorBinary(process.execPath):realpathSync(process.execPath),
    psql=operator?exactOperatorProgram("psql"):pgBinary();
  if(operator){
    const binary=lstatSync(node);
    assert.ok(binary.uid===0&&(binary.mode&0o022)===0&&node.startsWith("/usr/"),"Untrusted operator Node");
  }else assert.match(node,/^\/opt\/hostedtoolcache\/node\//);
  trace(node);trace(psql);
  assert.ok([...libs].some(x=>x.endsWith("/ld-linux-x86-64.so.2")));
  for(const lib of libs){
    const target=join(root,relative("/",lib));mkdirSync(dirname(target),{recursive:true});
    copyFileSync(lib,target);
  }
  const runtime=join(root,"runtime");mkdirSync(runtime,{mode:0o755});
  const copyBin=(source,name)=>{
    const target=join(runtime,name);
    copyFileSync(source,target);
    // cp preserves source regular-file permissions; no escalation.
    assert.equal(lstatSync(target).mode&0o005,0o005);
  };
  copyBin(node,"node");copyBin(psql,"psql");
  const connector=join(root,"connector");mkdirSync(connector,{mode:0o755});
  for(const file of ["private-phone-app-relay.mjs","private-phone-container-entry.mjs"]){
    copyFileSync(fileURLToPath(new URL("./"+file,import.meta.url)),join(connector,file));
  }
  mkdirSync(join(root,"etc"),{mode:0o755});
  writeFileSync(join(root,"etc","passwd"),"pilot:x:65534:65534:Pilot:/tmp:/nonexistent\n",{mode:0o644});
  writeFileSync(join(root,"etc","group"),"pilot:x:65534:\n",{mode:0o644});
}

export async function startPackagedDisposablePhoneApp({scopeEnv,depot,until}){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,api);assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.DB_URL,db);assert.equal(process.arch,"x64");
  assert.match(process.env.RUNNER_TEMP,/^\/home\/runner\/.+/);
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  return startPackagedPhoneApp({scopeEnv,depot,until,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    parent:process.env.RUNNER_TEMP,stack:project});
}

export async function startPackagedOperatorPhoneApp({scopeEnv,depot,key,parent,lease}){
  const pin=lease.admit();
  if(!pin||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(pin.origin)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)||
    !/^\/tmp\/depotflow-phone-operator-[a-zA-Z0-9]{6}$/.test(parent)||process.arch!=="x64")
    throw Error("Trusted operator packaged App prerequisites refused");
  return startPackagedPhoneApp({scopeEnv,depot,until:pin.cutoff,key,parent,lease,
    stack:"depotflow-private-android-setup"});
}

async function startPackagedPhoneApp({scopeEnv,depot,until,key,parent,stack,lease}){
  const dockerPath=lease?exactOperatorProgram("docker"):"docker";
  const tarPath=lease?exactOperatorProgram("tar"):"tar";
  const cmdEnv=lease?localOperatorDockerEnv(join(parent,"home")):process.env;
  const docker=(args,timeout)=>command(dockerPath,args,timeout,cmdEnv);
  const database=projectContainer("db",stack,docker), auth=projectContainer("kong",stack,docker);
  const temp=mkdtempSync(join(parent,"private-pilot-image-"));
  const root=join(temp,"root"), bundle=join(temp,"runtime.tar");
  const suffix=randomBytes(8).toString("hex"), network="df-private-phone-app-"+suffix;
  let image,net,container,relay,dbLinked=false,authLinked=false,stopped=false;
  const stop=async()=>{
    if(stopped)return;stopped=true;
    // No privilege or connection can outlive its exact one-shot container.
    let clean=true;
    const remove=(args,t)=>{try{docker(args,t);}catch{clean=false;}};
    if(container)remove(["rm","--force","--volumes",container],12000);
    if(relay)try{await relay.stop();}catch{clean=false;}
    if(authLinked)remove(["network","disconnect",net,auth]);
    if(dbLinked)remove(["network","disconnect",net,database]);
    if(net)remove(["network","rm",net]);
    if(image)remove(["image","rm",image],15000);
    rmSync(temp,{recursive:true,force:true});
    if(!clean)throw Error("Disposable packaged App did not cleanly stop");
  };
  let phase="build";
  try{
    if(!lease)await buildDisposablePhoneArtifact();
    else if(!lease.admit())throw Error("Phone operator lease closed");
    phase="artifact";
    mkdirSync(root,{mode:0o755});pack(root,Boolean(lease),cmdEnv);
    await slow(tarPath,["-C",root,"-cf",bundle,"."],90000,lease,cmdEnv);
    phase="import";
    image=await slow(dockerPath,["import","--change","LABEL org.depotflow.scope=disposable-private-phone-app",bundle],90000,lease,cmdEnv);
    assert.match(image,imageRef);
    phase="isolated-network";
    net=docker(["network","create","--internal","--driver","bridge","--opt",
      "com.docker.network.bridge.gateway_mode_ipv4=isolated",network]);
    assert.match(net,hash);
    assert.equal(docker(["network","inspect","--format",
      '{{.Internal}} {{.EnableIPv6}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}}',net]),"true false isolated");
    docker(["network","connect",net,database]);dbLinked=true;
    docker(["network","connect",net,auth]);authLinked=true;
    const ip=id=>docker(["inspect","--format",
      '{{with index .NetworkSettings.Networks "'+network+'"}}{{.IPAddress}}{{end}}',id]);
    const dbIP=ip(database),authIP=ip(auth);
    assert.ok(/^(\d{1,3}[.]){3}\d{1,3}$/.test(dbIP)&&/^(\d{1,3}[.]){3}\d{1,3}$/.test(authIP));
    phase="container-check";
    container=docker(["create","--pull","never","-i","--network",net,"--name",network+"-child",
      "--user","65534:65534","--log-driver","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges:true",
      "--pids-limit","96","--no-healthcheck","--dns","127.0.0.1","--tmpfs","/tmp:rw,noexec,nosuid,nodev,size=16777216",
      "--entrypoint","/runtime/node",image,"/connector/private-phone-container-entry.mjs"]);
    assert.match(container,hash);
    assert.equal(docker(["inspect","--format",
      "{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}} {{len .HostConfig.PortBindings}} {{len .HostConfig.Binds}} {{.Config.Tty}} {{.HostConfig.LogConfig.Type}} {{.Image}}",
      container]),"65534:65534 true false 0 0 false none "+image);
    phase="bound-app-start";
    if(lease&&!lease.admit())throw Error("Phone operator lease closed");
    const peer=spawn(dockerPath,["start","--attach","--interactive",container],{env:cmdEnv,stdio:["pipe","pipe","ignore"]});
    relay=await (lease?startOperatorPrivatePhoneRelay:startDisposablePrivatePhoneRelay)({lease,depot,until,peer,boot:{
      auth:authIP,db:dbIP,publicKey:key,
      role:scopeEnv.DEPOTFLOW_TEST_PHONE_DB_LOGIN,password:scopeEnv.DEPOTFLOW_TEST_PHONE_DB_PASSWORD,
      pin:scopeEnv.DEPOTFLOW_TEST_PHONE_PIN,sealKey:scopeEnv.DEPOTFLOW_TEST_PHONE_SEAL_KEY,
    }});
    assert.equal(docker(["inspect","--format","{{.State.Running}}",container]),"true");
    if(!lease)console.log("PASS: exact packaged production App is ready in the supervised non-root child with isolated Auth/PG and no published ports.");
    return {relay,stop,relayLogDriver:"none"};
  }catch{
    await stop();
    throw Error("Disposable packaged Phone App refused at "+phase);
  }
}
