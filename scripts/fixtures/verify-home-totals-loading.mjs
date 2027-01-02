import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function verifySignedHomeTotalsStates(page,depotHome,control){
  assert.equal(new URL(depotHome).origin,"http://127.0.0.1:3000");
  const home=await page.context().newPage();
  const armed=join(control,"hold"), observed=join(control,"observed"), failed=join(control,"fail");
  const waitForObserved=async(expected)=>{
    const until=Date.now()+15_000;
    while(!existsSync(observed)&&Date.now()<until)await delay(50);
    assert.ok(existsSync(observed),"Fixture did not intercept the real signed Home totals read");
    assert.equal(readFileSync(observed,"utf8"),expected);
  };
  rmSync(observed,{force:true});
  writeFileSync(armed,"hold\n",{mode:0o600});
  try {
    const navigate=home.goto(depotHome,{waitUntil:"commit",timeout:25_000});
    // The unchanged route cannot even commit until the blocked response is
    // released. The promise must not become an unhandled rejection on failure.
    navigate.catch(()=>{});
    await waitForObserved("held\n");
    const quick=home.getByRole("region",{name:"Quick actions",exact:true});
    const selling=quick.getByRole("link",{name:/^Selling price/});
    await selling.waitFor({timeout:4_000}).catch(()=>{
      assert.fail("Home quick actions are blocked by an already-observed daily totals response");
    });
    assert.equal(await quick.locator("a, button").count(),4);
    const money=home.getByRole("region",{name:"Today’s sales",exact:true});
    await money.getByRole("status").getByText("Loading today’s totals.",{exact:true}).waitFor({timeout:2_000});
    assert.equal(await money.getByText("Paid for drinks",{exact:true}).count(),0);
    assert.equal(await money.getByText(/Couldn’t load today’s totals/).count(),0);
    assert.ok(existsSync(armed),"The fixture released the sale read before the shortcut was usable");
    assert.equal((await navigate)?.status(),200);
    const href=await selling.getAttribute("href");
    assert.equal(href,new URL(depotHome).pathname+"/prices/manage?pending=1");
    await selling.click();
    await home.waitForURL(new URL(href,depotHome).href);
    await home.getByRole("heading",{name:"Selling prices",exact:true}).waitFor();
    rmSync(armed,{force:true});
    await home.goBack();
    await home.waitForURL(depotHome);
    await money.getByText("Paid for drinks",{exact:true}).waitFor();
    assert.equal(await money.getByText("Loading today’s totals.",{exact:true}).count(),0);
    assert.equal(await quick.locator("a, button").count(),4);
    assert.ok(await home.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    console.log("PASS: signed active Home's four quick actions are usable while real daily totals wait; opening Selling prices and going back restores the actual totals.");
    const destinations=()=>quick.locator("a, button").evaluateAll(nodes=>
      nodes.map(node=>[node.textContent,node.getAttribute("href"),node.hasAttribute("disabled")]));
    const expected=await destinations();
    rmSync(observed,{force:true});
    writeFileSync(failed,"fail\n",{mode:0o600});
    writeFileSync(armed,"hold\n",{mode:0o600});
    const failedLoad=home.reload({waitUntil:"commit",timeout:25_000});
    failedLoad.catch(()=>{});
    await waitForObserved("failed\n");
    await selling.waitFor({timeout:4_000});
    await money.getByRole("status").getByText("Loading today’s totals.",{exact:true}).waitFor();
    assert.deepEqual(await destinations(),expected);
    rmSync(armed,{force:true});
    assert.equal((await failedLoad)?.status(),200);
    const expectUnavailable=async()=>{
      await money.getByRole("status").getByText("Couldn’t load today’s totals. You can still open Records.",{exact:true}).waitFor();
      assert.equal(await money.locator("dl").count(),0,"A failed read must not render numeric totals");
      assert.equal(await money.getByText(/₦\s*0/).count(),0);
      await money.getByRole("link",{name:"View sales",exact:true}).waitFor();
      assert.deepEqual(await destinations(),expected);
    };
    await expectUnavailable();
    await selling.click();
    await home.waitForURL(new URL(href,depotHome).href);
    await home.getByRole("heading",{name:"Selling prices",exact:true}).waitFor();
    await home.goBack();
    await home.waitForURL(depotHome);
    await expectUnavailable();
    rmSync(failed,{force:true});
    assert.equal((await home.reload())?.status(),200);
    await money.getByText("Paid for drinks",{exact:true}).waitFor();
    assert.equal(await money.getByText(/Couldn’t load today’s totals/).count(),0);
    console.log("PASS: a real signed Home totals read failed while shortcuts and Back worked; Home showed no false totals and recovered after a fresh read.");
  } finally {
    rmSync(failed,{force:true});
    rmSync(armed,{force:true});
    rmSync(observed,{force:true});
    await home.close();
  }
}
