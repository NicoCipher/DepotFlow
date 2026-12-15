import assert from "node:assert/strict";
import { readFile,writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { stageDisposableEnrollmentStore } from "./phone-enrollment-store-pg.mjs";

const url="http://127.0.0.1:3000";
const helper=new URL("../../src/lib/phone-alerts/private-enrollment-adapter.ts",import.meta.url);
const path="/_depotflow/phone-alerts/";
const endpoint="https://fcm.googleapis.com/fcm/send/disposable_fixture_no_provider";
const p256dh="B"+"A".repeat(86), auth="A".repeat(22);
const sessionCookie="__Host-df-phone-device";

// Only the private authority/persistence adapter is replaced in disposable
// CI. The checked-in controls, route, worker, scope checks and action are real.
// This fixtures no endpoint delivery and stores no keys or endpoint data.
export function guardEnrollmentTrace(child,token){
  const forbidden=[endpoint,p256dh,auth,token];
  let leaked=false;
  for(const [input,output] of [[child.stdout,process.stdout],[child.stderr,process.stderr]]){
    const lines=createInterface({input,crlfDelay:Infinity});
    lines.on("line",line=>{
      if(forbidden.some(marker=>line.includes(marker))){leaked=true;return;}
      output.write(line+"\n");
    });
  }
  return ()=>{
    assert.equal(leaked,false,"Application trace contained a synthetic subscription/device credential canary");
  };
}

export async function installEnrollmentAuthorityFixture(ownerId,depotId){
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
  const token=randomBytes(32).toString("base64url");
  const store=await stageDisposableEnrollmentStore(ownerId,depotId,token);
  const source='import { disposablePostgresEnrollment } from "../../../scripts/fixtures/phone-enrollment-store-pg.mjs";\n'+
    original.replace(anchor,"  return disposablePostgresEnrollment();\n}");
  try{
    await writeFile(helper,source);
    return {token,store,env:store.env,async restore(){try{await writeFile(helper,original);}finally{store.restore();}}};
  }catch(error){store.restore();throw error;}
}

export async function verifySignedPhoneEnrollment({owner,foreign,depotId,token,store}){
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
  async function bind(target){
    // Playwright's URL-form cookie helper rewrites Secure from HTTP. Use
    // Chromium directly so the real host-only cookie keeps Secure on its
    // potentially trustworthy loopback URL, with no Domain attribute.
    const cdp=await target.context().newCDPSession(target);
    try {
      const result=await cdp.send("Network.setCookie",{
        name:sessionCookie,value:token,url:url+"/",path:"/",secure:true,httpOnly:true,sameSite:"Strict",
      });
      assert.equal(result.success,true,"Disposable secure device cookie was not accepted");
    }finally{await cdp.detach();}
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
    await bind(foreign);
    await expectOff(foreign);
    await bind(owner);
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
    store.rejectStaleOff();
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
    await control.getByRole("button",{name:"Turn off phone alerts",exact:true}).click();
    await control.getByText("Phone alerts are off for this device.",{exact:true}).waitFor();
    assert.equal(store.state(),"3|off|empty|reserved");
    assert.equal((await owner.evaluate(()=>window.diagnosticEnrollmentCounts)).unsubscribes,0);
    await owner.reload();
    await enable.waitFor();
    assert.equal(providerCalls,0);
    store.revokePin();
    await owner.reload();
    await owner.getByRole("heading",{name:"Your shop today",exact:true}).waitFor();
    assert.equal(await control.count(),0);
    await expectOff(owner);
    console.log("PASS: real signed opt-in/off persisted ciphertext under the pinned disposable PostgreSQL login, stale/foreign calls were inert, opt-out erased the blob, and revoked pin hid controls/worker; no provider request.");
  }finally{
    owner.context().off("request",countProvider);
  }
}
