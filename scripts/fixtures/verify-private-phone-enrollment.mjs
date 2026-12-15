import assert from "node:assert/strict";
import { readFile,writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const url="http://127.0.0.1:3000";
const helper=new URL("../../src/lib/phone-alerts/private-enrollment-adapter.ts",import.meta.url);
const path="/_depotflow/phone-alerts/";
const endpoint="https://fcm.googleapis.com/fcm/send/disposable_fixture_no_provider";
const p256dh="B"+"A".repeat(86), auth="A".repeat(22);
const sessionCookie="__Host-df-phone-device";

// Only the private authority/persistence adapter is replaced in disposable
// CI. The checked-in controls, route, worker, scope checks and action are real.
// This fixtures no endpoint delivery and stores no keys or endpoint data.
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
  const token=randomBytes(32).toString("base64url"), id="a7310000-0000-4000-8000-000000000099";
  const source=original.replace(anchor,()=>{
    return "  if(process.env.GITHUB_ACTIONS!==\"true\"||process.env.RUNNER_ENVIRONMENT!==\"github-hosted\"||"+
      "process.env.NODE_ENV!==\"development\"||process.env.NEXT_PUBLIC_SUPABASE_URL!==\"http://127.0.0.1:54321\"||"+
      "process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!==\"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY\")return null;\n"+
      "  const store=globalThis as typeof globalThis & {__dfDisposableAlertConsent?:{revision:number;state:\"on\"|\"off\"}};\n"+
      "  const binding=store.__dfDisposableAlertConsent??(store.__dfDisposableAlertConsent={revision:1,state:\"off\"});\n"+
      "  const token="+JSON.stringify(token)+", ownerId="+JSON.stringify(ownerId)+", depotId="+JSON.stringify(depotId)+
      ", deviceId="+JSON.stringify(id)+", key="+JSON.stringify(p256dh)+", endpoint="+JSON.stringify(endpoint)+";\n"+
      "  return {\n"+
      "    async resolve(input){\n"+
      "      if(input.deviceProof!==token||input.ownerId!==ownerId||(input.depotId&&input.depotId!==depotId))return null;\n"+
      "      return {kind:\"private-phone-preview-v1\",ownerId,depotId,deviceId,origin:\"http://127.0.0.1:3000\","+
      "revision:binding.revision,expiresAt:Date.now()+120000,applicationServerKey:key,state:binding.state};\n"+
      "    },\n"+
      "    async mutate({scope,deviceProof,subscription}){\n"+
      "      if(deviceProof!==token||scope.ownerId!==ownerId||scope.depotId!==depotId||scope.deviceId!==deviceId||"+
      "scope.revision!==binding.revision||scope.expiresAt<=Date.now()||(subscription&&subscription.endpoint!==endpoint))return \"held\";\n"+
      "      binding.revision++;binding.state=subscription?\"on\":\"off\";\n"+
      "      return binding.state;\n"+
      "    },\n"+
      "  };\n}";
  });
  await writeFile(helper,source);
  return {token,restore:()=>writeFile(helper,original)};
}

export async function verifySignedPhoneEnrollment({owner,foreign,depotId,token}){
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
    await enable.click();
    // An activation or permission prompt may have consumed the first tap.
    const first=control.getByRole("status");
    await first.waitFor();
    if((await first.textContent()).includes("Tap Enable again"))await enable.click();
    await control.getByText("Phone alerts are on for this device.",{exact:true}).waitFor();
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
    assert.equal((await owner.evaluate(()=>window.diagnosticEnrollmentCounts)).unsubscribes,0);
    await owner.reload();
    await enable.waitFor();
    assert.equal(providerCalls,0);
    console.log("PASS: actual signed enrollment is absent without device proof, denies foreign worker access, registers the scoped loopback worker only on tap, and confirms simulated opt-in/off with no provider request or browser unsubscribe.");
  }finally{
    owner.context().off("request",countProvider);
  }
}
