// Disposable signed pilot composition. No real Codespaces/GitHub identity,
// non-loopback bind, production API, provider SDK, sender or general proxy.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServerClient } from "@supabase/ssr";

const origin="http://127.0.0.1:3167";
const authURL="http://127.0.0.1:54321";
const cookieNS="__Host-df-pilot-auth", appCookieNS="sb-127-auth-token";
const proofName="__Host-df-phone-device";
const browserAuth=RegExp("^"+cookieNS+"(?:[.][0-9]{1,2})?$");
const authValue=/^[A-Za-z0-9._%=-]{1,4096}$/;
const deviceValue=/^[A-Za-z0-9_-]{43}$/;
const paths={signIn:"/pilot-sign-in",handoff:"/pilot-device",device:"/_depotflow/phone-alerts/device",
  enroll:"/_depotflow/phone-alerts/enrollment",worker:"/_depotflow/phone-alerts/worker-v1.js"};
// Canonicalize only known static suffixes. Cache-buster variants cannot
// grant a new path, and slash/backslash escapes or dot segments stay denied.
function knownAsset(raw){
  if(typeof raw!=="string"||raw.length>480||/%2f|%5c|%25/i.test(raw))return null;
  const [path,version,extra]=raw.split("?");
  if(extra!==undefined||(version!==undefined&&!/^v=\d{1,16}$/.test(version)))return null;
  try{
    const decoded=decodeURIComponent(path);
    if(!/^\/_next\/static\/(?:chunks|css|media)\/[A-Za-z0-9_~.@/()[\]+-]+\.(?:js|css|woff2)$/.test(decoded)||
        decoded.split("/").some(p=>p==="."||p===".."))return null;
    return decoded;
  }catch{return null;}
}
function admitAssetReferences(assets,source){
  const record=value=>{
    const key=knownAsset(value);
    if(key&&assets.size<320)assets.add(key);
  };
  for(const item of source.matchAll(/(?:src|href)="(\/_next\/static\/[^"<>]{1,450})"/g))record(item[1].replaceAll("&amp;","&"));
  // Turbopack modules/inline Flight manifests can identify dependencies
  // by relative static paths rather than SSR <script src> attributes.
  for(const item of source.matchAll(/["'](?:\/_next\/)?(static\/(?:chunks|css|media)\/[^"'<>\\\s]{1,440}\.(?:js|css|woff2))(?:\?v=\d{1,16})?["']/g))
    record("/_next/"+item[1]);
}

const signInForm='<!doctype html><html lang="en"><meta charset="utf-8"><title>Test depot sign-in</title>'+
  '<h1>Test depot sign-in</h1><form action="/pilot-sign-in" method="post">'+
  '<label>Email <input name="email" type="email" required></label>'+
  '<label>Password <input name="password" type="password" required></label><button>Sign in</button></form>';
const codeForm='<!doctype html><html lang="en"><meta charset="utf-8"><title>Link this device</title>'+
  '<h1>Link this device</h1><p>Enter the one-time private code given to you.</p>'+
  '<form action="/pilot-device" method="post"><label>Private device code <input name="ticket" autocomplete="off" '+
  'autocapitalize="none" spellcheck="false" required maxlength="43"></label><button>Link device</button></form>';
const html={"Content-Type":"text/html; charset=utf-8"};
const base={"Cache-Control":"private, no-store","Referrer-Policy":"same-origin",
  "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"};
const credentialFields=(req)=>{
  const raw=req.headers.cookie??"";
  if(typeof raw!=="string"||raw.length>10_000)return [];
  const found=new Map();
  for(const piece of raw.split(";")){
    const pair=piece.trim(), eq=pair.indexOf("=");
    if(eq<0)continue;
    const name=pair.slice(0,eq), value=pair.slice(eq+1);
    const approved=browserAuth.test(name)?authValue.test(value):name===proofName&&deviceValue.test(value);
    if(!approved)continue;
    if(found.has(name))return [];
    found.set(name,value);
  }
  return [...found].map(([name,value])=>({name,value}));
};
const boundedLength=(req,max)=>{
  const size=req.headers["content-length"];
  return typeof size==="string"&&/^\d{1,4}$/.test(size)&&Number(size)<=max&&!req.headers["transfer-encoding"];
};
const reply=(res,status,headers={},body="")=>{
  if(!res.headersSent&&!res.destroyed){res.writeHead(status,{...base,...headers});res.end(body);}
};

async function readLimited(stream,max){
  const chunks=[];
  let bytes=0;
  for await(const chunk of stream){
    bytes+=chunk.length;
    if(bytes>max)throw Error("fixture request size refused");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
export async function startDisposablePrivatePhoneIngress(scope){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,authURL);
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,authURL);
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  return startScopedPrivatePhoneIngress({...scope,origin,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    admitted:()=>true});
}

export async function startOperatorPrivatePhoneIngress({lease,scope}){
  const first=lease.admit();
  if(!first||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167[.]app[.]github[.]dev$/.test(first.origin)||!/^android-[a-f0-9-]{36}@example[.]test$/.test(scope.email??""))
    throw Error("Exact operator phone origin refused");
  return startScopedPrivatePhoneIngress({...scope,origin:first.origin,until:first.cutoff,
    admitted:()=>{const current=lease.admit();return current?.origin===first.origin&&current.cutoff===first.cutoff;}});
}

async function startScopedPrivatePhoneIngress({email,owner,depot,until,relay,origin,key,admitted}){
  assert.equal(typeof relay?.fetch,"function");
  assert.match(depot,/^[0-9a-f-]{36}$/);
  assert.match(owner,/^[0-9a-f-]{36}$/);
  assert.ok(Number.isSafeInteger(until)&&until>Date.now()+10_000&&until-Date.now()<=15*60_000);
  assert.ok(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key??""));
  const depotPath="/businesses/"+depot, assets=new Set();
  const diagnostics={known:0,staticUnknown:0,staticUnauthorized:0,staticBadStatus:0,staticBadMime:0,staticServed:0,staticError:0};
  let revoked=false, closed;
  const usable=()=>!revoked&&Date.now()<until&&admitted();
  const owned=async(client,knownUser)=>{
    const attempted=knownUser?{data:{user:knownUser}}:await client.auth.getUser();
    if(attempted.error||attempted.data.user?.id!==owner)return false;
    const {data,error}=await client.rpc("list_my_businesses_for_setup");
    return !error&&data?.some(x=>x.business_id===depot&&x.member_kind==="owner"&&x.business_status==="active");
  };
  const server=createServer(async(req,res)=>{
    try{
      const method=req.method??"", path=req.url??"";
      const same=()=>req.headers.origin===origin&&req.headers["sec-fetch-site"]==="same-origin";
      if(!usable()||req.headers.host!==new URL(origin).host||path.length>512)return reply(res,404);
      if(method==="GET"&&path===paths.signIn)return reply(res,200,{...html,
        "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'"},signInForm);
      if(method==="POST"&&path===paths.signIn){
        if(!same()||req.headers["content-type"]!=="application/x-www-form-urlencoded"||!boundedLength(req,768))return reply(res,404);
        const data=new URLSearchParams((await readLimited(req,768)).toString("utf8"));
        const entries=[...data.keys()];
        if(entries.length!==2||new Set(entries).size!==2||data.get("email")!==email||
          (data.get("password")??"").length<16||data.get("password").length>128)return reply(res,404);
        let written=[];
        const client=createServerClient(authURL,key,{
          cookieOptions:{name:cookieNS},cookies:{getAll:()=>[],setAll:values=>{written=values;}},
        });
        const auth=await client.auth.signInWithPassword({email,password:data.get("password")});
        if(auth.error||!await owned(client,auth.data.user)||!usable())return reply(res,404);
        const lifetime=Math.floor((until-Date.now())/1000);
        if(lifetime<1||!written.length||written.some(x=>!browserAuth.test(x.name)||!authValue.test(x.value)))return reply(res,404);
        const cookies=written.map(x=>x.name+"="+x.value+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+lifetime);
        return reply(res,303,{Location:paths.handoff,"Set-Cookie":cookies});
      }
      const assetKey=knownAsset(path);
      const handoff=(method==="GET"||method==="POST"&&same())&&path===paths.handoff;
      const home=method==="GET"&&path===depotPath, staticAsset=method==="GET"&&assetKey!==null&&assets.has(assetKey);
      if(method==="GET"&&assetKey&&!staticAsset)diagnostics.staticUnknown++;
      const worker=method==="GET"&&path===paths.worker&&req.headers["service-worker"]==="script"&&
        req.headers["sec-fetch-site"]==="same-origin";
      const write=(method==="POST"&&(path===paths.device||path===paths.enroll)||
        method==="DELETE"&&path===paths.enroll)&&same()&&req.headers["x-depotflow-depot"]===depot;
      if(!home&&!staticAsset&&!worker&&!write&&!handoff)return reply(res,404);
      const received=credentialFields(req), session=received.filter(x=>browserAuth.test(x.name));
      if(!session.length){if(staticAsset)diagnostics.staticUnauthorized++;return reply(res,404);}
      const signed=createServerClient(authURL,key,{
        cookieOptions:{name:cookieNS},cookies:{getAll:()=>session,setAll:()=>{}},
      });
      if(!await owned(signed)||!usable()){if(staticAsset)diagnostics.staticUnauthorized++;return reply(res,404);}
      if(handoff&&method==="GET")return reply(res,200,{...html,
        "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'"},codeForm);
      if(handoff&&(!boundedLength(req,256)||req.headers["content-type"]!=="application/x-www-form-urlencoded"))
        return reply(res,404);
      const safe={Host:new URL(origin).host,Cookie:received.map(x=>
        (x.name===proofName?x.name:appCookieNS+x.name.slice(cookieNS.length))+"="+x.value).join("; ")};
      let body;
      if(worker){
        safe["Service-Worker"]="script";safe["Sec-Fetch-Site"]="same-origin";
      }
      if(handoff){
        const field=[...new URLSearchParams((await readLimited(req,256)).toString("utf8"))];
        if(field.length!==1||field[0][0]!=="ticket"||!deviceValue.test(field[0][1]))return reply(res,404);
        body=Buffer.from(JSON.stringify({ticket:field[0][1]}));
        safe.Origin=origin;safe["Sec-Fetch-Site"]="same-origin";safe["X-DepotFlow-Depot"]=depot;
        safe["Content-Type"]="application/json";safe["Content-Length"]=body.length;
      }
      if(write){
        safe.Origin=origin;safe["Sec-Fetch-Site"]="same-origin";safe["X-DepotFlow-Depot"]=depot;
        if(method==="POST"){
          if(req.headers["content-type"]!=="application/json"||!boundedLength(req,1024))return reply(res,404);
          body=await readLimited(req,1024);
          safe["Content-Type"]="application/json";safe["Content-Length"]=body.length;
        }else if(req.headers["transfer-encoding"]||
          (req.headers["content-length"]&&req.headers["content-length"]!=="0"))return reply(res,404);
      }
      if(!usable())return reply(res,404);
      let next;
      try{next=await relay.fetch(handoff?paths.device:path,method,safe,body);}
      catch{if(staticAsset)diagnostics.staticError++;return reply(res,404);}
      if(!usable())return reply(res,404);
      if(write||handoff){
        if(next.code===409&&!handoff)return reply(res,409);
        if(next.code!==204)return reply(res,404);
        if(path===paths.device||handoff){
          const candidate=next.headers["set-cookie"];
          if(!Array.isArray(candidate)||candidate.length!==1||
            !/^__Host-df-phone-device=[A-Za-z0-9_-]{43}; Max-Age=[1-9][0-9]{0,3}; Path=\/; Secure; HttpOnly; SameSite=Strict$/.test(candidate[0]))return reply(res,404);
          return handoff?reply(res,303,{Location:depotPath,"Set-Cookie":candidate}):reply(res,204,{"Set-Cookie":candidate});
        }
        return reply(res,204);
      }
      const mime=next.headers["content-type"]??"";
      if(next.code!==200){if(staticAsset)diagnostics.staticBadStatus++;return reply(res,404);}
      if(worker){
        if(!mime.startsWith("text/javascript")||next.headers["service-worker-allowed"]!=="/_depotflow/phone-alerts/")return reply(res,404);
        return reply(res,200,{"Content-Type":mime,"Service-Worker-Allowed":"/_depotflow/phone-alerts/"},next.data);
      }
      if(home){
        if(!mime.startsWith("text/html"))return reply(res,404);
        admitAssetReferences(assets,next.data.toString("utf8"));
        diagnostics.known=assets.size;
        return reply(res,200,{"Content-Type":mime},next.data);
      }
      if(!/^(?:application\/javascript|text\/javascript|text\/css|font\/woff2|application\/font-woff2)\b/i.test(mime)){diagnostics.staticBadMime++;return reply(res,404);}
      if(/javascript|text\/css/i.test(mime))admitAssetReferences(assets,next.data.toString("utf8"));
      diagnostics.known=assets.size;
      diagnostics.staticServed++;
      return reply(res,200,{"Content-Type":mime},next.data);
    }catch{return reply(res,404);}
  });
  server.requestTimeout=8000;
  server.headersTimeout=4000;
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(3167,"127.0.0.1",resolve);
  });
  let timer;
  const stop=()=>{
    if(closed)return closed;
    revoked=true;clearTimeout(timer);
    closed=new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    server.closeAllConnections();
    return closed;
  };
  timer=setTimeout(()=>{void stop().catch(()=>{});},until-Date.now());
  timer.unref();
  return {origin,signIn:origin+paths.signIn,stop,diagnostics:()=>({...diagnostics})};
}
