import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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
      assert.equal(await confirmed.getByRole("link",{name:/check low stock/i}).count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    }
    rmSync(armed,{force:true});
    await page.reload();
    await quick.waitFor();
    assert.equal(await warning.count(),0,"Verified responses must clear the stock warning");
    console.log("PASS: signed Depot Home keeps confirmed alerts and four shortcuts during a stock read failure; clears the warning on recovery at 320/768/1280 px.");
  } finally {
    rmSync(armed,{force:true});
    rmSync(observed,{force:true});
    await page.close();
  }
}
