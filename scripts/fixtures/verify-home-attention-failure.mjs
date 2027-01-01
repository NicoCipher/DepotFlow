import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function verifySignedHomeAttentionFailure(signedPage,depotHome,control) {
  assert.equal(new URL(depotHome).origin,"http://127.0.0.1:3000");
  const page=await signedPage.context().newPage();
  const armed=join(control,"fail-low-stock"), observed=join(control,"observed-low-stock");
  const warning=page.getByText("Low stock couldn't be checked. Open Stock to review counts.",{exact:true});
  const quick=page.getByRole("region",{name:"Quick actions",exact:true});
  const confirmed=page.getByRole("region",{name:"Needs attention",exact:true});
  try {
    for(const width of [320,768,1280]){
      await page.setViewportSize({width,height:880});
      rmSync(observed,{force:true});
      writeFileSync(armed,"fail one signed read\n",{mode:0o600});
      assert.equal((await page.goto(depotHome))?.status(),200);
      await warning.waitFor({timeout:8_000});
      assert.ok(existsSync(observed),"The actual authorized stock read must have been intercepted");
      assert.equal(await quick.locator("a,button").count(),4);
      assert.equal(await confirmed.count(),1,"Confirmed price alerts should remain visible independently");
      assert.equal(await confirmed.locator('a[href*="filter=low"]').count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    }
    rmSync(armed,{force:true});
    await page.reload();
    await quick.waitFor();
    await page.getByText(/^Checking low stock/).waitFor({state:"hidden"});
    assert.equal(await warning.count(),0,"Verified responses must clear the stock warning");
    console.log("PASS: signed Depot Home keeps confirmed alerts and four shortcuts during a stock read failure; clears the warning on recovery at 320/768/1280 px.");
  } finally {
    rmSync(armed,{force:true});
    rmSync(observed,{force:true});
    await page.close();
  }
}

// Use the existing signed context and actual local PostgREST response. The
// released marker catches a false pass if the bounded hold times out.
export async function verifySignedHomeLowStockHold(signedPage,depotHome,control,paused) {
  assert.equal(new URL(depotHome).origin,"http://127.0.0.1:3000");
  const page=await signedPage.context().newPage();
  const armed=join(control,"hold-low-stock"), held=join(control,"held-low-stock"),
    released=join(control,"released-low-stock");
  const checking=page.getByText(/^Checking low stock\./);
  const quick=page.getByRole("region",{name:"Quick actions",exact:true});
  const attention=page.getByRole("region",{name:"Needs attention",exact:true});
  const assertHeld=()=>assert.ok(existsSync(armed)&&existsSync(held)&&!existsSync(released),
    "The actual low-stock response was released before checkout was usable");
  try {
    for(const marker of [held,released])rmSync(marker,{force:true});
    writeFileSync(armed,"hold one signed read\n",{mode:0o600});
    const start=performance.now();
    const navigation=page.goto(depotHome,{waitUntil:"commit",timeout:25_000});
    navigation.catch(()=>{});
    const until=Date.now()+15_000;
    while(!existsSync(held)&&Date.now()<until)await delay(50);
    assertHeld();
    await checking.waitFor({timeout:4_000});
    await quick.waitFor({timeout:4_000});
    assert.equal(await quick.locator("a,button").count(),4);
    assert.equal(await attention.locator('a[href*="filter=low"]').count(),0,
      "Unverified low stock must not become a task");
    const sale=page.getByRole("link",{name:"Record a sale",exact:true});
    await sale.waitFor({timeout:4_000});
    const readyMs=Math.round(performance.now()-start);
    // Existing seeded paused drafts are real disposable UI drafts; no need
    // to create or save a sale for this check.
    const href=new URL(depotHome).pathname+(paused?"/sales?paused=1":"/sales");
    const task=paused?attention.locator(`a[href="${href}"]`).first():sale;
    if(paused){
      await task.waitFor({state:"attached",timeout:4_000});
      if(!await task.isVisible())await attention.locator("details:not([open]) > summary").click();
    }
    await task.waitFor({timeout:4_000});
    assert.equal(await task.getAttribute("href"),href);
    assertHeld();
    // Both images are of the signed synthetic Home; never capture customer data.
    const screenshotDir=join(process.env.RUNNER_TEMP,"depotflow-home-stock-proof");
    mkdirSync(screenshotDir,{recursive:true});
    await page.screenshot({path:join(screenshotDir,paused?"paused-loading.png":"sale-loading.png"),timeout:2_000});
    assertHeld();
    assert.equal((await navigation)?.status(),200);
    await task.click({timeout:4_000});
    // Navigation reached the destination in CI, but the browser's document
    // load event waits for the deliberately held previous response. Check
    // the URL commit AND usable destination controls instead of that event.
    await page.waitForURL(new URL(href,depotHome).href,{waitUntil:"commit",timeout:4_000});
    await page.getByRole("heading",{name:paused?"Paused sales":"Who is buying?",exact:true}).waitFor({timeout:4_000});
    if(paused)assert.equal(await page.getByRole("button",{name:"Resume sale",exact:true}).count(),3);
    assertHeld();
    console.log(`PASS: signed Home ${paused?"Resume sales":"Record a sale"} usable before held stock response; Home ready in ${readyMs}ms, checkout in ${Math.round(performance.now()-start)}ms.`);
    rmSync(armed,{force:true});
    const reloadStart=performance.now();
    await page.goto(depotHome);
    await quick.waitFor();
    const normalReadyMs=Math.round(performance.now()-reloadStart);
    await checking.waitFor({state:"hidden"});
    await quick.waitFor();
    assert.equal(await quick.locator("a,button").count(),4);
    assert.equal(await page.getByText(/Low stock couldn't be checked/).count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.screenshot({path:join(screenshotDir,paused?"paused-loaded.png":"sale-loaded.png")});
    console.log(`INFO: signed Home without injected delay visible in ${normalReadyMs}ms (disposable CI, not production).`);
  } finally {
    for(const marker of [armed,held,released])rmSync(marker,{force:true});
    await page.close();
  }
}

// Regression for the actual one-to-many transition seen by the signed
// retail-price click: a later low-stock result must not replace or hide
// the primary price link or change where it leads.
export async function verifyStablePriceAttentionDuringStockRead(page,depotHome,pendingHref,control){
  assert.equal(new URL(depotHome).origin,"http://127.0.0.1:3000");
  assert.equal(pendingHref,new URL(depotHome).pathname+"/prices/manage?unit=bottle&retailPending=1");
  const armed=join(control,"hold-low-stock"), held=join(control,"held-low-stock"),
    released=join(control,"released-low-stock");
  const checking=page.getByText(/^Checking low stock\./);
  const attention=page.getByRole("region",{name:"Needs attention",exact:true});
  const primary=attention.locator(`a[href="${pendingHref}"]`).first();
  try {
    for(const marker of [held,released])rmSync(marker,{force:true});
    writeFileSync(armed,"hold one signed read\n",{mode:0o600});
    const navigation=page.goto(depotHome,{waitUntil:"commit",timeout:25_000});
    navigation.catch(()=>{});
    const until=Date.now()+15_000;
    while(!existsSync(held)&&Date.now()<until)await delay(50);
    assert.ok(existsSync(held)&&!existsSync(released));
    await checking.waitFor({timeout:4_000});
    assert.equal((await navigation)?.status(),200);
    await primary.waitFor({timeout:4_000});
    assert.equal(await attention.locator("summary").count(),0,"The fixture must start with one price task");
    const anchor=await primary.elementHandle();
    assert.ok(anchor);
    await anchor.focus();
    const label=await primary.getAttribute("aria-label");
    assert.equal(await primary.getAttribute("href"),pendingHref);
    assert.ok(!existsSync(released),"The price shortcut must be usable before release");
    rmSync(armed,{force:true});
    await checking.waitFor({state:"hidden"});
    await attention.locator("summary").waitFor();
    assert.ok(await primary.evaluate((current,previous)=>current===previous,anchor),
      "Adding a low-stock alert must preserve the existing primary Link");
    assert.equal(await primary.getAttribute("href"),pendingHref);
    assert.equal(await primary.getAttribute("aria-label"),label);
    assert.ok(await primary.isVisible());
    assert.ok(await primary.evaluate(node=>document.activeElement===node),"Focused price action lost focus");
    await primary.click();
    await page.waitForURL(new URL(pendingHref,depotHome).href,{waitUntil:"commit"});
    await page.getByRole("heading",{name:"Selling prices",exact:true}).waitFor();
    console.log("PASS: late verified low-stock alert keeps the same visible focused primary price link and opens Selling prices.");
    await anchor.dispose();
  } finally {
    for(const marker of [armed,held,released])rmSync(marker,{force:true});
  }
}
