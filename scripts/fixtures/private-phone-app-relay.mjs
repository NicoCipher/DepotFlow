// Private one-child data channel for the existing disposable production App.
// No listener/port for the relay, generic shell, or application credentials.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { fileURLToPath } from "node:url";

const fixtureOrigin="http://127.0.0.1:3167";
const api="http://127.0.0.1:54321";
const depotID="a7300000-0000-4000-9000-000000000001";
const folder="/_depotflow/phone-alerts/";
const device=folder+"device", enroll=folder+"enrollment", worker=folder+"worker-v1.js";
const requestCap=32*1024, replyCap=12*1024*1024, maxInflight=16;
const idPattern=/^[0-9a-f]{24}$/;
const digest=nonce=>createHash("sha256").update("private-phone-relay-v1:"+nonce).digest("hex");
const deny={code:404,headers:{},data:""};
const childFlag="--disposable-phone-relay-v1";

function frame(output,value,limit){
  const body=Buffer.from(JSON.stringify(value));
  if(body.length<1||body.length>limit)throw Error("Private app channel frame refused");
  const packet=Buffer.allocUnsafe(body.length+4);
  packet.writeUInt32BE(body.length,0);body.copy(packet,4);
  output.write(packet);
}
function receive(input,limit,onRecord,onError){
  const header=Buffer.alloc(4);
  let h=0,p=0,packet,dead=false;
  input.on("error",()=>{if(!dead){dead=true;onError();}});
  input.on("data",data=>{
    if(dead)return;
    try{
      let i=0;
      while(i<data.length){
        if(!packet){
          const n=Math.min(4-h,data.length-i);
          data.copy(header,h,i,i+n);h+=n;i+=n;
          if(h<4)continue;
          const size=header.readUInt32BE();
          if(size<1||size>limit)throw Error("Invalid frame");
          packet=Buffer.allocUnsafe(size);p=0;
        }
        const n=Math.min(packet.length-p,data.length-i);
        data.copy(packet,p,i,i+n);p+=n;i+=n;
        if(p===packet.length){
          const message=JSON.parse(packet.toString("utf8"));
          h=0;p=0;packet=undefined;
          onRecord(message);
        }
      }
    }catch{dead=true;onError();}
  });
}
function safeStatic(raw){
  if(raw.length>480||/%2f|%5c|%25/i.test(raw))return false;
  const [path,version,extra]=raw.split("?");
  if(extra!==undefined||(version!==undefined&&!/^v=\d{1,16}$/.test(version)))return false;
  try{
    const decoded=decodeURIComponent(path);
    return /^\/_next\/static\/(?:chunks|css|media)\/[A-Za-z0-9_~.@/()[\]+-]+\.(?:js|css|woff2)$/.test(decoded)&&
      !decoded.split("/").some(x=>x==="."||x==="..");
  }catch{return false;}
}
function classify(method,path,depot){
  if(typeof path!=="string"||path.length>512)return null;
  if(method==="GET"&&path==="/businesses/"+depot)return "home";
  if(method==="GET"&&path===worker)return "worker";
  if(method==="GET"&&safeStatic(path))return "asset";
  if((method==="POST"&&(path===device||path===enroll))||(method==="DELETE"&&path===enroll))return "mutation";
  return null;
}
function safeHeaders(raw,kind,depot,method,body,origin){
  const host=new URL(origin).host;
  if(!raw||raw.Host!==host||typeof raw.Cookie!=="string"||raw.Cookie.length>10_000)return null;
  const names=new Set();
  const tokens=raw.Cookie.split("; ");
  if(tokens.length>12)return null;
  for(const pair of tokens){
    const eq=pair.indexOf("="), name=pair.slice(0,eq),value=pair.slice(eq+1);
    if(eq<1||names.has(name))return null;
    if(!(/^sb-127-auth-token(?:\.[0-9]{1,2})?$/.test(name)&&/^[A-Za-z0-9._%=-]{1,4096}$/.test(value))&&
      !(name==="__Host-df-phone-device"&&/^[A-Za-z0-9_-]{43}$/.test(value)))return null;
    names.add(name);
  }
  if(![...names].some(x=>x.startsWith("sb-127-auth-token")))return null;
  const out={Host:host,Cookie:raw.Cookie};
  if(kind==="worker"){
    if(raw["Service-Worker"]!=="script"||raw["Sec-Fetch-Site"]!=="same-origin")return null;
    out["Service-Worker"]="script";out["Sec-Fetch-Site"]="same-origin";
  }
  if(kind==="mutation"){
    if(raw.Origin!==origin||raw["Sec-Fetch-Site"]!=="same-origin"||raw["X-DepotFlow-Depot"]!==depot)return null;
    out.Origin=origin;out["Sec-Fetch-Site"]="same-origin";out["X-DepotFlow-Depot"]=depot;
    if(method==="POST"){
      if(raw["Content-Type"]!=="application/json"||body.length<1||body.length>1024)return null;
      out["Content-Type"]="application/json";out["Content-Length"]=body.length;
    }
  }
  if(method!=="POST"&&body.length)return null;
  return out;
}

function localApp(message,depot,origin){
  const {path,method,headers,data}=message;
  const kind=classify(method,path,depot);
  if(!kind||typeof data!=="string"||data.length>1370)return Promise.resolve(deny);
  const body=Buffer.from(data,"base64");
  if(body.toString("base64")!==data||body.length>1024)return Promise.resolve(deny);
  const vetted=safeHeaders(headers,kind,depot,method,body,origin);
  if(!vetted)return Promise.resolve(deny);
  return new Promise(resolve=>{
    const client=request({host:"127.0.0.1",port:3101,path,method,headers:vetted,timeout:4500},incoming=>{
      const chunks=[];
      let total=0;
      const limit=(kind==="asset"?8:2)*1024*1024;
      incoming.on("error",()=>resolve(deny));
      incoming.on("data",block=>{
        total+=block.length;
        if(total>limit)incoming.destroy();
        else if(kind!=="mutation")chunks.push(block);
      });
      incoming.on("end",()=>{
        const allowedHeaders={};
        const type=incoming.headers["content-type"];
        if(typeof type==="string")allowedHeaders["content-type"]=type;
        if(kind==="worker"&&incoming.headers["service-worker-allowed"]===folder)allowedHeaders["service-worker-allowed"]=folder;
        if(path===device&&incoming.statusCode===204&&Array.isArray(incoming.headers["set-cookie"])&&
          incoming.headers["set-cookie"].length===1&&
          /^__Host-df-phone-device=[A-Za-z0-9_-]{43}; Max-Age=[1-9][0-9]{0,3}; Path=\/; Secure; HttpOnly; SameSite=Strict$/.test(incoming.headers["set-cookie"][0]))
          allowedHeaders["set-cookie"]=incoming.headers["set-cookie"];
        resolve({code:incoming.statusCode,headers:allowedHeaders,
          data:incoming.statusCode===200&&kind!=="mutation"?Buffer.concat(chunks).toString("base64"):""});
      });
      incoming.on("close",()=>{if(!incoming.complete)resolve(deny);});
    });
    client.on("timeout",()=>client.destroy());
    client.on("error",()=>resolve(deny));
    client.end(body.length?body:undefined);
  });
}

export function servePrivatePhoneRelay(beforeHello){
  let initialized=false, preparing=false, usable=false, count=0, until=0, scope;
  const fail=()=>process.exit(1);
  process.stdout.on("error",fail);
  process.stdin.once("end",()=>process.exit(0));
  receive(process.stdin,requestCap,message=>{
    if(!initialized){
      if(preparing||message?.kind!=="hello"||typeof message.nonce!=="string"||!(/^[0-9a-f]{64}$/.test(message.nonce))||
        ((message.origin===undefined||message.origin===fixtureOrigin)?message.depot!==depotID:
          (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(message.origin)||!/^[0-9a-f-]{36}$/.test(message.depot)))||!Number.isSafeInteger(message.until)||message.until<=Date.now()||
        message.until-Date.now()>15*60_000)return fail();
      preparing=true;until=message.until;scope={depot:message.depot,origin:message.origin??fixtureOrigin};
      // Only the exact live child sends ready after its own private App has
      // started. The boot material and app output are never frame responses.
      void Promise.resolve().then(()=>beforeHello?.(message.boot,scope)).then(()=>{
        if(Date.now()>=until)return fail();
        initialized=true;usable=true;
        frame(process.stdout,{kind:"hello",pid:process.pid,challenge:digest(message.nonce)},replyCap);
      }).catch(fail);
      return;
    }
    if(!usable||message?.kind!=="request"||typeof message.id!=="string"||
      !idPattern.test(message.id)||count>=maxInflight)return fail();
    if(Date.now()>=until){
      usable=false;
      frame(process.stdout,{id:message.id,result:deny},replyCap);
      process.stdin.pause();
      process.exitCode=0;
      setImmediate(()=>process.exit(0));
      return;
    }
    count++;
    void localApp(message,scope.depot,scope.origin).then(result=>frame(process.stdout,
      {id:message.id,result:Date.now()<until?result:deny},replyCap),fail).catch(fail).finally(()=>{count--;});
  },fail);
}

export async function startDisposablePrivatePhoneRelay({depot,until,peer,boot}){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,api);
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(depot,depotID);
  return startScopedRelay({depot,until,peer,boot,origin:fixtureOrigin});
}

export async function startOperatorPrivatePhoneRelay({lease,depot,peer,boot}){
  const exact=lease.admit();
  if(!exact||!peer||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(exact.origin)||!/^[0-9a-f-]{36}$/.test(depot))
    throw Error("Exact private relay origin refused");
  return startScopedRelay({depot,until:exact.cutoff,peer,boot,origin:exact.origin});
}

async function startScopedRelay({depot,until,peer,boot,origin}){
  assert.ok(Number.isSafeInteger(until)&&until>Date.now()&&until-Date.now()<15*60_000);
  const nonce=randomBytes(32).toString("hex");
  const child=peer??spawn(process.execPath,[fileURLToPath(import.meta.url),childFlag],{
    env:{PATH:process.env.PATH},stdio:["pipe","pipe","ignore"],
  });
  const expectedPID=peer?1:child.pid;
  const pending=new Map();
  let handshake=false, closed=false, readyResolve, timer, leaseTimer;
  const ready=new Promise(resolve=>{readyResolve=resolve;});
  const reaped=new Promise(resolve=>child.once("close",resolve));
  const close=()=>{
    if(closed)return;
    closed=true;clearTimeout(timer);clearTimeout(leaseTimer);
    readyResolve(false);
    for(const record of pending.values()){clearTimeout(record.timer);record.resolve(deny);}
    pending.clear();
    child.stdin.destroy();
    if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");
  };
  child.on("error",close);child.once("close",close);child.stdin.on("error",close);
  receive(child.stdout,replyCap,message=>{
    if(!handshake){
      if(message?.kind!=="hello"||message.pid!==expectedPID||message.challenge!==digest(nonce))return close();
      handshake=true;clearTimeout(timer);readyResolve(true);return;
    }
    const record=pending.get(message?.id);
    if(!record||!message.result||!Number.isInteger(message.result.code)||
      typeof message.result.data!=="string"||!message.result.headers)return close();
    pending.delete(message.id);clearTimeout(record.timer);
    record.resolve({...message.result,data:Buffer.from(message.result.data,"base64")});
  },close);
  timer=setTimeout(close,peer?30_000:4000);
  leaseTimer=setTimeout(close,until-Date.now());
  try{frame(child.stdin,{kind:"hello",nonce,depot,until,boot,origin},requestCap);}catch{close();}
  if(!await ready){await reaped;throw Error("Disposable private app relay did not answer the pinned challenge");}
  return {
    fetch(path,method,headers,body){
      if(!handshake||closed||Date.now()>=until||pending.size>=maxInflight)
        return Promise.resolve({...deny,data:Buffer.alloc(0)});
      return new Promise(resolve=>{
        const id=randomBytes(12).toString("hex");
        const timer=setTimeout(close,6500);
        pending.set(id,{timer,resolve});
        try{frame(child.stdin,{kind:"request",id,path,method,headers,
          data:body===undefined?"":Buffer.from(body).toString("base64")},requestCap);}
        catch{close();}
      });
    },
    closed:reaped,
    async stop(){close();await reaped;},
  };
}
if(process.argv[2]===childFlag)servePrivatePhoneRelay();
