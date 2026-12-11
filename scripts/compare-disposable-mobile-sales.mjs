import {once} from "node:events";
import {readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, request as requestContext } from "playwright";
import { createServerClient } from "@supabase/ssr";
const api="http://127.0.0.1:54321",app="http://127.0.0.1:3000",db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const depotTimezone="Africa/Lagos";

export async function compareDisposableMobileSales({sql,depot,password}) {
 assert.equal(process.env.GITHUB_ACTIONS,"true");
 assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
 assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
 assert.equal(process.env.DB_URL,db);
 assert.equal(process.env.API_URL,api);
 assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
 assert.match(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,/^sb_publishable_/);
 assert.match(depot,/^[0-9a-f-]{36}$/);
 let browserCookies=[];
 const auth=createServerClient(api,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{
   cookies:{getAll:()=>browserCookies,setAll:(rows)=>{browserCookies=rows.filter(row=>row.value).map(({name,value})=>({name,value}));}},
 });
 const authResult=await auth.auth.signInWithPassword({email:"rehearsal-owner-a@example.test",password});
 assert.ifError(authResult.error);
 const membership=await auth.rpc("list_my_businesses_for_setup");
 assert.ifError(membership.error);
 assert.deepEqual(membership.data.map(row=>row.business_id),[depot]);
 assert.ok(browserCookies.length);
 const state={cookies:browserCookies.map(({name,value})=>({
   name,value,domain:"127.0.0.1",path:"/",expires:-1,httpOnly:false,secure:false,sameSite:"Lax"
 })),origins:[]};
const route="/businesses/"+depot+"/sales";
const rehearsal=app+route;
const initialSales=sql("select count(*) from public.sales where business_id='"+depot+"'");
const trace="/tmp/depot-sales-rpc-"+randomUUID()+".ndjson";
writeFileSync(trace,"",{mode:0o600,flag:"wx"});
const tracer=fileURLToPath(new URL("./trace-disposable-sales-rpcs.mjs",import.meta.url));
async function compare(variant) {
 const clickLoad=variant==="click-overlap";
 const expected=["check_business_deposit_sale_request","depot_original_checkout_access"];
 const child=spawn(process.execPath,["--import",tracer,"node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env:{...process.env,DEPOTFLOW_SALES_ENTRY_PREFLIGHT:"false",DEPOTFLOW_SALES_CODE_WARMUP:"false",DEPOTFLOW_SALES_CODE_ON_CLICK:String(clickLoad),DEPOTFLOW_DISPOSABLE_SALES_RPC_TRACE:trace}});
 let b;
 try{
  let ready=false;
  for(let i=0;i<40 && child.exitCode===null;i++){
   try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2000)})).ok){ready=true;break;}}catch{}
   await delay(500);
  }
  assert.ok(ready,"Optimized disposable app did not start");
  b=await chromium.launch();
 // Probe without a page: no navigation prefetch can enter the RPC trace.
 const probe=await requestContext.newContext({storageState:state});
 try {
   const offset=readFileSync(trace,"utf8").length;
   const response=await probe.get(rehearsal,{maxRedirects:0});
   assert.equal(response.status(),200,"A/B probe must not redirect to sign-in");
   assert.match(await response.text(),/Who is buying\?/);
   const calls=readFileSync(trace,"utf8").slice(offset).trim().split("\n").filter(Boolean).map(JSON.parse);
   assert.deepEqual(calls.map(x=>x.name).sort(),expected,"Sales must use the same existing access and recovery checks in both arms");
   assert.ok(calls.every(x=>x.status===200),"Sales must not silently fall back");
   console.log("DEPOTFLOW_SALES_REQUEST_RPC_TRACE "+JSON.stringify({variant,calls}));
 } finally { await probe.dispose(); }
 async function testMobileEntry({entry,dwellMs,profile,network,cpu,saveData=false,repeats=1}) {
 const timingContext=await b.newContext({storageState:state,viewport:{width:393,height:852},isMobile:true,hasTouch:true,timezoneId:depotTimezone});
 if(saveData) await timingContext.addInitScript(() => {
   if (navigator.connection) Object.defineProperty(navigator.connection,"saveData",{configurable:true,get:()=>true});
 });
 const timingPage=await timingContext.newPage();
 try {
   const context=timingPage.context();
   const cdp=await context.newCDPSession(timingPage);
   const nav=timingPage.getByRole("navigation",{name:"Mobile shop",exact:true});
   const saleLink=entry==="home-button" ? timingPage.getByRole("link",{name:"Record a sale",exact:true})
     : nav.getByRole("link",{name:"Sale",exact:true});
   const step=timingPage.getByRole("region",{name:"Original depot checkout"});
   const homeUrl=app+"/businesses/"+depot;
   const initialCount=sql("select count(*) from public.sales where business_id='"+depot+"'");
   await cdp.send("Network.enable");
   await cdp.send("Network.setCacheDisabled",{cacheDisabled:false});
   const measure=async()=> {
     const label=variant+":"+profile+":"+entry+":"+dwellMs;
     await cdp.send("Network.emulateNetworkConditions",network);
     await cdp.send("Emulation.setCPUThrottlingRate",{rate:cpu});
     const samples=[];
     for(let i=0;i<repeats;i++){
       const homeStarted=performance.now();
       assert.equal((await timingPage.goto(homeUrl)).status(),200);
       await saleLink.waitFor({state:"visible"});
       const homeVisibleMs=Math.round(performance.now()-homeStarted);
       const networkHint=await timingPage.evaluate(()=>({
         saveData:navigator.connection?.saveData,effectiveType:navigator.connection?.effectiveType,
         downlink:navigator.connection?.downlink,
       }));
       if (saveData) assert.equal(networkHint.saveData,true,"Save-Data setup failed");
       if(dwellMs>0) await delay(dwellMs);
       const homeScriptBytes=await timingPage.evaluate(()=>performance.getEntriesByType("resource")
         .filter(entry=>/\.js$/.test(new URL(entry.name).pathname))
         .reduce((sum, entry)=>sum+entry.transferSize,0));
       await saleLink.evaluate(el=>{
         window.depotTimingTap=null;
         el.addEventListener("click",()=>{
           window.depotTimingTap=performance.timeOrigin+performance.now();
         },{capture:true,once:true});
       });
       // Resource Timing remains on the same document across soft navigation.
       // Clear Home's earlier entries; in-flight work is labelled pre-tap below.
       await timingPage.evaluate(()=>{
         performance.clearResourceTimings();
         performance.clearMarks("depotflow-sales-code-activation");
       });
       const traceOffset=readFileSync(trace,"utf8").length;
       const start=await timingPage.evaluate(()=>performance.timeOrigin+performance.now());
       await saleLink.tap();
       await timingPage.waitForURL(rehearsal);
       await step.getByRole("heading",{name:"Who is buying?",exact:true}).waitFor();
       const search=step.getByRole("searchbox",{name:"Search by name or phone"});
       const firstBuyer=step.getByRole("list",{name:"Choose a customer"}).getByRole("button").first();
       await search.waitFor({state:"visible"});
       await firstBuyer.waitFor({state:"visible"});
       const end=await timingPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
         resolve({
           origin:performance.timeOrigin, end:performance.timeOrigin+performance.now(), tap:window.depotTimingTap,
           activated:performance.getEntriesByName("depotflow-sales-code-activation","mark").length > 0,
         });
       }))));
       assert.ok(end.end>=start,"monotonic checkout timing");
       const text="unmatched-mobile-timing-fixture";
       // A visually present input alone is not evidence that React is handling it.
       // Keep the interaction time separate so Playwright typing is not attributed
       // to the navigation itself.
       await search.fill(text);
       await firstBuyer.waitFor({state:"hidden"});
       const searchReady=await timingPage.evaluate(()=>performance.timeOrigin+performance.now());
       const calls = readFileSync(trace,"utf8").slice(traceOffset).trim().split("\n").filter(Boolean).map(JSON.parse);
       const resourcePhases=await timingPage.evaluate(({route,tap})=>{
         if(tap===null)return null;
         const epoch=performance.timeOrigin;
         const groups={route:[],script:[],style:[],other:[]};
         for(const point of performance.getEntriesByType("resource")){
           const u=new URL(point.name);
           if(u.origin!==location.origin)continue;
           const group=u.pathname===route?"route":
             /\.js$/.test(u.pathname)?"script":/\.css$/.test(u.pathname)?"style":"other";
           if(group==="other")continue;
           const begin=epoch+point.startTime-tap;
           const firstByte=epoch+point.responseStart-tap;
           const complete=epoch+point.responseEnd-tap;
           if(complete<0)continue; // a speculative request completed before the tap
           groups[group].push({startedMs:Math.round(begin),firstByteMs:point.responseStart?Math.round(firstByte):null,
             completedMs:Math.round(complete),transferBytes:point.transferSize,bodyBytes:point.encodedBodySize,
             initiator:point.initiatorType});
         }
         return groups;
       },{route,tap:end.tap});
       // A real document fallback is a diagnostic outcome, not a flaky timing assertion.
       samples.push({firstTapInContext:i===0,activated:end.activated,homeVisibleMs,homeScriptBytes,networkHint,rpcs:calls,resourcePhases,visibleMs:Math.round(end.end-(end.tap??start)),interactiveByMs:Math.round(searchReady-(end.tap??start)),sameDocument:end.tap!=null,clock:end.tap==null?"driver":"tap"});
     }
     console.log("DEPOTFLOW_MOBILE_SALES_TIMING "+JSON.stringify({label,cpu,network,entry,dwellMs,saveData,samples}));
   };
   await measure();
   assert.equal(sql("select count(*) from public.sales where business_id='"+depot+"'"),initialCount);
 }finally{await timingPage.context().close();}
 }
 const normal={offline:false,latency:90,downloadThroughput:500000,uploadThroughput:125000};
 const constrained={offline:false,latency:230,downloadThroughput:187500,uploadThroughput:62500};
 // Each scenario starts from a separate browser profile and empty asset cache.
 await testMobileEntry({entry:"home-button",dwellMs:0,profile:"normal",network:normal,cpu:4});
 await testMobileEntry({entry:"home-button",dwellMs:1150,profile:"normal",network:normal,cpu:4});
 await testMobileEntry({entry:"bottom-tab",dwellMs:1150,profile:"normal",network:normal,cpu:4,repeats:2});
 await testMobileEntry({entry:"home-button",dwellMs:1150,profile:"save-data",network:constrained,cpu:4,saveData:true});

 }finally{
  await b?.close();
  if(child.exitCode===null){const ended=once(child,"exit");child.kill();await ended;}
 }
}
try {
 for(const variant of ["no-warmup","click-overlap","click-overlap","no-warmup"]) await compare(variant);
 assert.equal(sql("select count(*) from public.sales where business_id='"+depot+"'"),initialSales);
}finally{unlinkSync(trace);}

}
