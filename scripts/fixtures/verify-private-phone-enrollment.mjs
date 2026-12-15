import assert from "node:assert/strict";
import { readFile,writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { stageDisposableEnrollmentStore } from "./phone-enrollment-store-pg.mjs";

const helper=new URL("../../src/lib/phone-alerts/private-enrollment-adapter.ts",import.meta.url);
const path="/_depotflow/phone-alerts/";
const endpoint="https://fcm.googleapis.com/fcm/send/disposable_fixture_no_provider";
const p256dh="B"+"A".repeat(86), auth="A".repeat(22);
const sessionCookie="__Host-df-phone-device";

// Only the private authority/persistence adapter is replaced in disposable
// CI. The checked-in controls, route, worker, scope checks and action are real.
// This fixtures no endpoint delivery and stores no keys or endpoint data.
export function guardEnrollmentTrace(child,ticket,{quiet=false}={}){
  const forbidden=[endpoint,p256dh,auth,ticket];
  let leaked=false;
  for(const [input,output] of [[child.stdout,process.stdout],[child.stderr,process.stderr]]){
    const lines=createInterface({input,crlfDelay:Infinity});
    lines.on("line",line=>{
      if(forbidden.some(marker=>line.includes(marker))||/__Host-df-phone-device=[A-Za-z0-9_-]{43}/.test(line)){leaked=true;return;}
      if(!quiet)output.write(line+"\n");
    });
  }
  return ()=>{
    assert.equal(leaked,false,"Application trace contained a synthetic subscription/device credential canary");
  };
}

export async function installEnrollmentAuthorityFixture(ownerId,depotId,origin){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.match(ownerId,/^[0-9a-f-]{36}$/);
  assert.equal(depotId,"a7300000-0000-4000-9000-000000000001");
  const original=await readFile(helper,"utf8");
  const anchor="  return null;\n}";
  assert.equal(original.split(anchor).length,2,"Inactive adapter anchor moved");
  const ticket=randomBytes(32).toString("base64url");
  const store=await stageDisposableEnrollmentStore(ownerId,depotId,ticket,origin);
  const source='import { disposablePostgresEnrollment } from "../../../scripts/fixtures/phone-enrollment-store-pg.mjs";\n'+
    original.replace(anchor,"  return disposablePostgresEnrollment();\n}");
  try{
    await writeFile(helper,source);
    return {ticket,store,env:store.env,async restore(){try{await writeFile(helper,original);}finally{store.restore();}}};
  }catch(error){store.restore();throw error;}
}

export async function verifySignedPhonePilotOperatorHandoff({owner,foreign,depotId,ticket,store,url="http://127.0.0.1:3000",visibleHandoff=false}){
  const route=url+"/businesses/"+depotId;
  const worker=url+path+"worker-v1.js";
  const fake={endpoint,expirationTime:null,keys:{p256dh,auth}};
  const installDouble=page=>page.addInitScript(data=>{
    const counts={permission:0,subscriptions:0,unsubscribes:0};
    window.diagnosticEnrollmentCounts=counts;
    let consent="default", retained=null;
    Object.defineProperty(Notification,"permission",{get:()=>consent});
    Object.defineProperty(Notification,"requestPermission",{value:async ()=>{counts.permission++;consent="granted";return consent;}});
    Object.defineProperty(PushManager.prototype,"getSubscription",{value:async ()=>retained});
    Object.defineProperty(PushManager.prototype,"subscribe",{value:async ()=>{
      counts.subscriptions++;
      retained={toJSON:()=>data,unsubscribe:async ()=>{counts.unsubscribes++;return true;}};
      return retained;
    }});
  },fake);
  async function bind(target,claim=ticket){
    return target.evaluate(async ({path,depotId,ticket})=>{
      const res=await fetch(path,{method:"POST",credentials:"same-origin",redirect:"error",
        headers:{"Content-Type":"application/json","X-DepotFlow-Depot":depotId},
        body:JSON.stringify({ticket})});
      return {status:res.status,body:await res.text(),cache:res.headers.get("Cache-Control")};
    },{path:path+"device",depotId,ticket:claim});
  }
  const expectOff=async page=>{
    const r=await page.request.get(worker,{headers:{"Service-Worker":"script","Sec-Fetch-Site":"same-origin"}});
    assert.equal(r.status(),404);
    assert.match(r.headers()["cache-control"]??"",/no-store/);
  };
  let providerCalls=0;
  const countProvider=req=>{if(req.url().startsWith("https://fcm.googleapis.com/"))providerCalls++;};
  owner.context().on("request",countProvider);
  try{
    await installDouble(owner);
    await owner.goto(route);
    await owner.getByRole("heading",{name:"Your shop today",exact:true}).waitFor();
    assert.equal(await owner.getByRole("region",{name:"Phone alerts",exact:true}).count(),0);
    await expectOff(owner);
    assert.equal(store.state(),"1|off|empty|none");
    assert.equal(store.hasPendingBinding(),true);
    await foreign.goto(route);
    const denied=await bind(foreign);
    assert.deepEqual(denied,{status:404,body:"",cache:"private, no-store"});
    assert.equal((await foreign.context().cookies()).some(c=>c.name===sessionCookie),false);
    await expectOff(foreign);
    assert.equal((await bind(owner,"A".repeat(43))).status,404);
    const wrong=await owner.request.post(url+path+"device",{
      headers:{"Origin":"https://outside.invalid","Sec-Fetch-Site":"cross-site","X-DepotFlow-Depot":depotId},
      data:{ticket},
    });
    assert.equal(wrong.status(),404);
    assert.equal(wrong.headers()["set-cookie"],undefined);
    assert.equal(store.hasPendingBinding(),true);
    if(visibleHandoff){
      await owner.goto(url+"/pilot-device");
      await owner.getByLabel("Private device code").fill(ticket);
      const claim=owner.waitForResponse(r=>r.url()===url+"/pilot-device"&&r.request().method()==="POST");
      await owner.getByRole("button",{name:"Link device",exact:true}).click();
      const accepted=await claim;
      assert.equal(accepted.status(),303);
      assert.equal((await accepted.allHeaders()).location,"/businesses/"+depotId);
      await owner.waitForURL(url+"/businesses/"+depotId);
      assert.equal((await owner.getByLabel("Private device code").count()),0);
      const replay=await bind(owner);
      assert.equal(replay.status,404);
      console.log("PASS: visible private one-device code was redeemed by the signed browser without a secret in any URL.");
    }else{
      const pair=await Promise.all([bind(owner),bind(owner)]);
      assert.deepEqual(pair.map(r=>r.status).sort(),[204,404]);
      assert.ok(pair.every(r=>r.body===""&&r.cache==="private, no-store"));
    }
    assert.equal(store.hasPendingBinding(),false);
    const observed=(await owner.context().cookies()).filter(c=>c.name===sessionCookie);
    assert.equal(observed.length,1);
    const cookie=observed[0];
    const proof=cookie.value;
    assert.match(proof,/^[A-Za-z0-9_-]{43}$/);
    assert.ok(proof!==ticket);
    assert.deepEqual([cookie.domain,cookie.path,cookie.secure,cookie.httpOnly,cookie.sameSite],
      ["127.0.0.1","/",true,true,"Strict"]);
    assert.ok(cookie.expires*1000>Date.now());
    assert.equal(store.matchesDeviceProof(proof),true);
    assert.equal((await bind(owner)).status,404);
    assert.equal((await owner.context().cookies()).find(c=>c.name===sessionCookie)?.value===proof,true);
    assert.deepEqual(await owner.evaluate(()=>window.diagnosticEnrollmentCounts),{permission:0,subscriptions:0,unsubscribes:0});
    assert.equal(await owner.evaluate(async ()=>(await navigator.serviceWorker.getRegistrations()).length),0);
    console.log("PASS: real signed private device POST issued one scoped browser cookie from the durable one-time ticket; no worker or permission before consent.");
    await owner.reload();
    const control=owner.getByRole("region",{name:"Phone alerts",exact:true});
    const enable=control.getByRole("button",{name:"Enable phone alerts",exact:true});
    await enable.waitFor();
    assert.deepEqual(await owner.evaluate(()=>window.diagnosticEnrollmentCounts),{permission:0,subscriptions:0,unsubscribes:0});
    assert.equal(await owner.evaluate(async ()=>(await navigator.serviceWorker.getRegistrations()).length),0);
    assert.equal((await owner.request.get(worker)).status(),404,"Ordinary worker script GET must remain private");
    const wrongOrigin=await owner.request.post(url+path+"enrollment",{
      headers:{"Origin":"https://outside.invalid","Sec-Fetch-Site":"cross-site","X-DepotFlow-Depot":depotId},
      data:fake,
    });
    assert.equal(wrongOrigin.status(),404);
    assert.equal(await wrongOrigin.text(),"");
    assert.equal(wrongOrigin.headers()["set-cookie"],undefined);
    const validHeaders={"Origin":url,"Sec-Fetch-Site":"same-origin","X-DepotFlow-Depot":depotId,"Content-Type":"application/json"};
    for(const data of ["{"," ".repeat(1025)]){
      const malformed=await owner.request.post(url+path+"enrollment",{headers:validHeaders,data});
      assert.equal(malformed.status(),404);
      assert.equal(await malformed.text(),"");
      assert.equal(malformed.headers()["set-cookie"],undefined);
    }
    assert.equal(store.state(),"1|off|empty|none");
    const accepted=owner.waitForResponse(response=>response.url()===url+path+"enrollment"&&
      response.request().method()==="POST"&&response.status()===204);
    accepted.catch(()=>{});
    await owner.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(button=>
      button.textContent==="Enable phone alerts"&&!button.disabled),undefined,{timeout:12_000});
    await enable.click();
    // An activation or permission prompt may have consumed the first tap.
    const first=control.getByRole("status");
    await first.waitFor();
    if((await first.textContent()).includes("Tap Enable again"))await enable.click();
    await control.getByText("Phone alerts are on for this device.",{exact:true}).waitFor({timeout:7000});
    const acceptedResponse=await accepted;
    // Chromium does not retain a body buffer for an actual HTTP 204.
    assert.equal(acceptedResponse.status(),204);
    const acceptedHeaders=await acceptedResponse.allHeaders();
    assert.ok([undefined,"0"].includes(acceptedHeaders["content-length"]));
    assert.equal(acceptedHeaders["set-cookie"],undefined);
    assert.equal(store.state(),"2|on|sealed|reserved");
    store.rejectStaleOff(proof);
    assert.equal(store.state(),"2|on|sealed|reserved");
    assert.deepEqual(await owner.evaluate(()=>window.diagnosticEnrollmentCounts),{permission:1,subscriptions:1,unsubscribes:0});
    const registration=await owner.evaluate(async scope=>{
      const reg=await navigator.serviceWorker.getRegistration(scope);
      return reg?{scope:reg.scope,script:reg.active?.scriptURL}:null;
    },path);
    assert.deepEqual(registration,{scope:url+path,script:worker});
    // Refresh proves the UI came from the scoped server adapter, not only
    // client state; fixture browser permissions remain fake throughout.
    await owner.reload();
    const disablePath=url+path+"enrollment";
    const deleteHeaders={"Origin":url,"Sec-Fetch-Site":"same-origin","X-DepotFlow-Depot":depotId};
    const crossOff=owner.request.delete(disablePath,{headers:{...deleteHeaders,"Origin":"https://outside.invalid"}});
    const foreignOff=foreign.request.delete(disablePath,{headers:deleteHeaders});
    const deleteFromSignedBrowser=body=>owner.evaluate(async ({url,depotId,body})=>{
      const res=await fetch(url,{method:"DELETE",credentials:"same-origin",
        headers:{"X-DepotFlow-Depot":depotId,...(body?{"Content-Type":"application/json"}:{})},body});
      return {status:res.status,body:await res.text()};
    },{url:disablePath,depotId,body});
    assert.deepEqual(await deleteFromSignedBrowser(JSON.stringify({notAllowed:true})),{status:404,body:""});
    for(const denied of await Promise.all([crossOff,foreignOff])){
      assert.equal(denied.status(),404);
      assert.equal(await denied.text(),"");
      assert.equal(denied.headers()["set-cookie"],undefined);
    }
    assert.equal(store.state(),"2|on|sealed|reserved");
    const offResponse=owner.waitForResponse(r=>r.url()===disablePath&&r.request().method()==="DELETE");
    await control.getByRole("button",{name:"Turn off phone alerts",exact:true}).click();
    await control.getByText("Phone alerts are off for this device.",{exact:true}).waitFor();
    const turnedOff=await offResponse;
    assert.equal(turnedOff.status(),204);
    const offHeaders=await turnedOff.allHeaders();
    assert.equal(offHeaders["set-cookie"],undefined);
    assert.ok([undefined,"0"].includes(offHeaders["content-length"]));
    assert.equal(store.state(),"3|off|empty|reserved");
    // Chromium treats loopback as secure; Playwright's separate API client
    // does not replay this actual host-only Secure cookie on HTTP loopback.
    const replayResponse=owner.waitForResponse(r=>r.url()===disablePath&&r.request().method()==="DELETE");
    assert.deepEqual(await deleteFromSignedBrowser(undefined),{status:204,body:""});
    assert.equal((await (await replayResponse).allHeaders())["set-cookie"],undefined);
    assert.equal(store.state(),"3|off|empty|reserved");
    console.log("PASS: exact signed bodyless DELETE disabled the scoped device, invalid requests were inert, and replay made no write.");
    assert.equal((await owner.evaluate(()=>window.diagnosticEnrollmentCounts)).unsubscribes,0);
    await owner.reload();
    await enable.waitFor();
    assert.equal(providerCalls,0);
    store.revokePin(proof);
    await owner.reload();
    await owner.getByRole("heading",{name:"Your shop today",exact:true}).waitFor();
    assert.equal(await control.count(),0);
    await expectOff(owner);
    console.log("PASS: real signed opt-in/off persisted ciphertext under the pinned disposable PostgreSQL login, stale/foreign calls were inert, opt-out erased the blob, and revoked pin hid controls/worker; no provider request.");
  }finally{
    owner.context().off("request",countProvider);
  }
}
