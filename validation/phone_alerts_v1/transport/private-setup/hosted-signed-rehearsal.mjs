// Chromium and real local GoTrue/PostgREST behind a loopback-only TLS fixture.
// No actual app forwarding, deployment, mail or push.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import * as sdk from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { setupResponse } from "./rehearsal-http.mjs";
import { createRehearsalSessionFactory } from "./rehearsal-supabase.mjs";

const apiOrigin="http://127.0.0.1:54321";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.API_URL,apiOrigin);
assert.equal(process.env.DB_URL,db);
assert.match(process.env.SECRET_KEY??"",/^sb_secret_[A-Za-z0-9_-]+$/);
assert.match(process.env.PUBLISHABLE_KEY??"",/^sb_publishable_[A-Za-z0-9_-]+$/);
const sql=(command)=>execFileSync("psql",[db,"-XAtq","-v","ON_ERROR_STOP=1","-c",command],
  {encoding:"utf8",timeout:10_000}).trim();
assert.equal(sql("select current_setting('server_version_num')::int/10000"),"17");
const gate=sql("select enabled from private.business_auth_signup_gate where singleton");
const selection=sql("select enabled from private.business_selection_gate where singleton");
for(const value of [gate,selection])assert.match(value,/^[tf]$/);
const flag=(value)=>value==="t"?"true":"false";
const authAdmin=createClient(apiOrigin,process.env.SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const createSynthetic=async()=>{
  const email="android-"+randomUUID()+"@example.test";
  const password=randomBytes(24).toString("base64url")+"!1a";
  const result=await authAdmin.auth.admin.createUser({email,password,email_confirm:true});
  assert.ok(!result.error && result.data.user?.id,"Disposable GoTrue could not create a synthetic session");
  const id=result.data.user.id;
  assert.match(id,/^[0-9a-f-]{36}$/);
  return {id,email,password};
};
let owner, outsider, browser, server, certificateDir;
const depotId=randomUUID();
try {
  sql("update private.business_auth_signup_gate set enabled=true where singleton");
  try { owner=await createSynthetic(); outsider=await createSynthetic(); }
  finally { sql("update private.business_auth_signup_gate set enabled="+flag(gate)+" where singleton"); }
  sql(`begin;
    insert into private.businesses(id,status) values ('${depotId}','active');
    insert into private.business_memberships(business_id,user_id,member_kind,status)
      values ('${depotId}','${owner.id}','owner','active');
    insert into public.business_profiles(business_id,name,address,phone)
      values ('${depotId}','Test depot','Disposable Android fixture','08000000099');
    update private.business_selection_gate set enabled=true where singleton;
    commit;`);
  const host="depotflow-ci-fixture-3167.app.github.dev";
  const origin="https://"+host;
  const preview=origin+"/_depotflow/phone-alerts/preview";
  assert.match(process.env.GITHUB_SHA??"",/^[a-f0-9]{40}$/);
  const runtime=Object.freeze({origin,apiOrigin,deploymentSha:process.env.GITHUB_SHA});
  const pin=Object.freeze({purpose:"depotflow-android-setup-only",origin,apiOrigin,sourceSha:runtime.deploymentSha,
    ownerId:owner.id,depotId,issuedAt:Date.now()-1,expiresAt:Date.now()+90_000});
  let active=true;
  const createSession=createRehearsalSessionFactory({sdk,publishableKey:process.env.PUBLISHABLE_KEY,
    cookiePrefix:"__Host-df-preview-"+randomBytes(10).toString("hex"),cookieLifetime:90});
  // Real socket and HTTPS cookie/redirect delivery. Browser DNS mapping is
  // fixture-only, isolated to loopback. No cloud forwarding or external URL.
  assert.ok(process.env.RUNNER_TEMP?.startsWith("/home/runner/"), "Expected an isolated hosted runner");
  certificateDir=mkdtempSync(join(process.env.RUNNER_TEMP,"depotflow-setup-tls-"));
  const keyPath=join(certificateDir,"key.pem"), certPath=join(certificateDir,"cert.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,
    "-out",certPath,"-days","1","-subj","/CN="+host,"-addext","subjectAltName=DNS:"+host],
    {stdio:"ignore",timeout:10_000});
  let account=owner;
  server=createServer({key:readFileSync(keyPath),cert:readFileSync(certPath)},async (request,response)=>{
    try {
      if(request.socket.remoteAddress!=="127.0.0.1"||request.headers.host!==host){
        response.writeHead(404).end();return;
      }
      let body;
      if(request.method==="POST"){
        let seen=0;
        const chunks=[];
        for await(const chunk of request){
          seen+=chunk.length;
          if(seen>2048){response.writeHead(413).end();return;}
          chunks.push(chunk);
        }
        body=Buffer.concat(chunks).toString("utf8");
      }
      const result=await setupResponse({
        req:{requestTarget:request.url,host:request.headers.host,method:request.method,
          origin:request.headers.origin,contentType:request.headers["content-type"],
          body,cookie:request.headers.cookie},
        runtime,createSession,testEmail:account.email,verifyLease:async()=>active,loadPin:async()=>active?pin:null,
      });
      response.writeHead(result.status,result.headers).end(result.body);
    }catch{
      if(!response.headersSent)response.writeHead(404);
      response.end();
    }
  });
  server.requestTimeout=5000;
  server.headersTimeout=5000;
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  assert.equal(server.address().address,"127.0.0.1");
  browser=await chromium.launch({headless:true, args:[
    "--no-proxy-server","--host-resolver-rules=MAP "+host+" 127.0.0.1:"+server.address().port+", MAP * ^NOTFOUND",
  ]});
  async function phone(fixtureAccount) {
    account=fixtureAccount; // The fixture uses these two browsers serially.
    const session=await browser.newContext({viewport:{width:390,height:844},isMobile:true,
      hasTouch:true,serviceWorkers:"block",ignoreHTTPSErrors:true});
    await session.route("**/*",async route=>{
      if(new URL(route.request().url()).origin===origin)await route.continue();
      else await route.abort();
    });
    return session;
  }
  const session=await phone(owner);
  const page=await session.newPage();
  assert.equal((await page.goto(preview))?.status(),404);
  await page.goto(origin+"/sign-in");
  await page.getByLabel("Test email").fill(owner.email);
  await page.getByLabel("Test password").fill(owner.password);
  const accepted=page.waitForResponse(r=>r.request().method()==="POST"&&r.url()===origin+"/sign-in");
  await page.getByRole("button",{name:"Sign in"}).click();
  const loginResponse=await accepted;
  const loginHeaders=await loginResponse.request().allHeaders();
  assert.equal(loginHeaders.origin,origin,"Browser sign-in must preserve the exact origin; null is denied");
  assert.equal(loginResponse.status(),303,"Valid browser sign-in must issue the fixed redirect");
  await page.waitForURL(preview);
  await page.getByRole("heading",{name:"Phone alerts"}).waitFor();
  assert.equal((await page.reload())?.status(),200);
  const realCookies=await session.cookies(origin);
  assert.ok(realCookies.some(c=>c.name.startsWith("__Host-")&&c.secure&&c.httpOnly&&c.sameSite==="Strict"));
  assert.equal((await page.goto(origin+"/_depotflow/phone-alerts/worker-v1.js"))?.status(),404);
  const foreign=await phone(outsider);
  const other=await foreign.newPage();
  await other.goto(origin+"/sign-in");
  await other.getByLabel("Test email").fill(outsider.email);
  await other.getByLabel("Test password").fill(outsider.password);
  const deny=other.waitForResponse(r=>r.request().method()==="POST"&&r.url()===origin+"/sign-in");
  await other.getByRole("button",{name:"Sign in"}).click();
  assert.equal((await deny).status(),404);
  assert.equal((await foreign.cookies(origin)).length,0);
  sql(`update private.business_memberships set status='disabled' where business_id='${depotId}' and user_id='${owner.id}'`);
  assert.equal((await page.goto(preview))?.status(),404);
  active=false;
  console.log("PASS: real local GoTrue/PostgREST, authenticated Android-sized setup, no public route, foreign/revoked denied");
} finally {
  await browser?.close();
  if(server){server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));}
  if(certificateDir)rmSync(certificateDir,{recursive:true,force:true});
  sql("update private.business_selection_gate set enabled="+flag(selection)+" where singleton");
  // The enclosing CI workflow destroys this isolated test DB as a unit.
}
