import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

// Optional, disposable-only measurement. The normal signed dev rehearsal
// still runs unchanged after this diagnostic closes its browser and server.
export async function measureCompiledMobileSales({api,app,db,depot,depotTimezone,password,sql}){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_COMPILED_TIMING_PROBE,"I_VERIFY_SYNTHETIC_LOOPBACK_ONLY");
  assert.equal(api,"http://127.0.0.1:54321");
  assert.equal(app,"http://127.0.0.1:3000");
  assert.equal(db,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.DB_URL,db);
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  const oldGate=sql("select enabled from private.full_checkout_pilot where singleton and business_id='"+depot+"'");
  assert.match(oldGate,/^[tf]$/);
  const readState=()=>({
    sales:sql("select count(*) from public.sales where business_id='"+depot+"'"),
    stock:sql("select coalesce(json_agg(json_build_array(product_id,total_bottles) order by product_id),'[]'::json) from public.stock where business_id='"+depot+"'")
  });
  const before=readState(),homeUrl=app+"/businesses/"+depot,route=homeUrl+"/sales";
  let server,browser,measurementError;
  try {
    sql("update private.full_checkout_pilot set enabled=true where singleton and business_id='"+depot+"'");
    execFileSync(process.execPath,["node_modules/next/dist/bin/next","build"],{stdio:"inherit",env:process.env,timeout:240000});
    server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env:process.env});
    let ready=false;
    for(let i=0;i<90;i++){
      if(server.exitCode!==null)break;
      try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break;}}catch{}
      await delay(1000);
    }
    assert.ok(ready,"Compiled loopback server did not start");
    browser=await chromium.launch();
    const ctx=await browser.newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true,timezoneId:depotTimezone});
    const page=await ctx.newPage();
    await page.goto(app+"/sign-in");
    await page.getByLabel("Email").fill("rehearsal-owner-a@example.test");
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL(u=>!u.pathname.startsWith("/sign-in"),{timeout:15000});
    const cdp=await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    const nav=page.getByRole("navigation",{name:"Mobile shop",exact:true});
    const saleLink=nav.getByRole("link",{name:"Sale",exact:true});
    const step=page.getByRole("region",{name:"Original depot checkout"});
    const measure=async(label,network,cpu,cacheDisabled)=>{
      await cdp.send("Network.setCacheDisabled",{cacheDisabled});
      await cdp.send("Network.emulateNetworkConditions",network);
      await cdp.send("Emulation.setCPUThrottlingRate",{rate:cpu});
      const samples=[];
      for(let i=0;i<3;i++){
        assert.equal((await page.goto(homeUrl)).status(),200);
        await saleLink.waitFor({state:"visible"});
        await saleLink.evaluate(el=>{
          window.depotTimingTap=null;
          el.addEventListener("click",()=>{window.depotTimingTap=performance.timeOrigin+performance.now();},{capture:true,once:true});
        });
        const mark=await page.evaluate(()=>({started:performance.timeOrigin+performance.now(),origin:performance.timeOrigin}));
        await saleLink.tap();
        await page.waitForURL(route);
        await step.getByRole("heading",{name:"Who is buying?",exact:true}).waitFor();
        const search=step.getByRole("searchbox",{name:"Search by name or phone"});
        const buyer=step.getByRole("list",{name:"Choose a customer"}).getByRole("button").first();
        await search.waitFor({state:"visible"});
        await buyer.waitFor({state:"visible"});
        const end=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({
          origin:performance.timeOrigin,end:performance.timeOrigin+performance.now(),tap:window.depotTimingTap
        })))));
        assert.ok(end.end>=mark.started);
        let attempts=0,searchReady=null;
        const expires=performance.now()+8000;
        while(performance.now()<expires){
          if(attempts)await search.clear({timeout:1000});
          await search.fill("unmatched-mobile-timing-fixture",{timeout:1000});
          attempts++;
          try{
            await buyer.waitFor({state:"hidden",timeout:250});
            searchReady=await page.evaluate(()=>performance.timeOrigin+performance.now());
            break;
          }catch(error){if(error?.name!=="TimeoutError")throw error;}
        }
        const sameDocument=end.origin===mark.origin;
        const measuredTap=sameDocument&&typeof end.tap==="number"?end.tap:mark.started;
        samples.push({visibleMs:Math.round(end.end-measuredTap),
          interactiveByMs:searchReady===null?null:Math.round(searchReady-measuredTap),
          attempts,clock:sameDocument&&typeof end.tap==="number"?"tap":"driver",
          mode:sameDocument?"same-document":"new-document"});
      }
      console.log("DEPOTFLOW_MOBILE_SALES_TIMING "+JSON.stringify({label,cpu,network,cacheDisabled,samples}));
      assert.ok(samples.every(x=>x.interactiveByMs!==null),"A signed customer picker did not respond to filtering");
    };
    const mobile={offline:false,latency:90,downloadThroughput:500000,uploadThroughput:125000};
    await measure("compiled loopback",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1},1,true);
    await measure("compiled mobile, cache disabled",mobile,4,true);
    await measure("compiled mobile, normal cache",mobile,4,false);
    assert.deepEqual(readState(),before,"Timing probe must not write sales or change stock");
  } catch(error) {
    // After verified cleanup, the normal dev suite still runs; the original
    // runner then fails the optional diagnostic if it did not complete.
    measurementError=error;
  } finally {
    try{if(browser)await browser.close();}
    finally{
      try{
        if(server&&server.exitCode===null&&server.signalCode===null){
          const stopped=once(server,"exit").then(()=>true);
          server.kill();
          if(!await Promise.race([stopped,delay(5000,false,{ref:false})])){
            server.kill("SIGKILL");
            assert.ok(await Promise.race([stopped,delay(5000,false,{ref:false})]),"Compiled loopback server did not stop");
          }
        }
      }
      finally{
        sql("update private.full_checkout_pilot set enabled="+(oldGate==="t"?"true":"false")+" where singleton and business_id='"+depot+"'");
        assert.equal(sql("select enabled from private.full_checkout_pilot where singleton and business_id='"+depot+"'"),oldGate,"Pilot fixture flag was not restored");
        assert.deepEqual(readState(),before,"Timing probe changed sale or stock data");
      }
    }
  }
  return measurementError;
}
