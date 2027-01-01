import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// The existing signed disposable test has just created a real, unsubmitted
// one-bottle Wholesale sale at ₦110; the fixture retail price is ₦150.
export async function verifyPausedPricing(page, checkout) {
  assert.equal(page.url(), "http://127.0.0.1:3000/businesses/a7300000-0000-4000-9000-000000000001/sales");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY, "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:54321");
  await checkout.getByRole("button", {name:"Pause",exact:true}).click();
  await checkout.getByRole("button", {name:"Paused sales 1",exact:true}).click();
  await page.getByRole("heading", {name:"Paused sales",exact:true}).waitFor();
  const card=page.getByRole("listitem").filter({
    has:page.getByRole("button",{name:"Resume sale",exact:true}),
  });
  assert.equal(await card.count(),1);
  await card.getByText("₦110",{exact:true}).waitFor();
  await card.getByText("1 bottle · Wholesale",{exact:true}).waitFor();
  assert.doesNotMatch(await card.innerText(), /₦150|Bottle price is not set/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const screenshots=join(process.env.RUNNER_TEMP,"depotflow-paused-pricing-proof");
  mkdirSync(screenshots,{recursive:true});
  await page.screenshot({path:join(screenshots,"paused-wholesale.png")});
  await card.getByRole("button",{name:"Resume sale",exact:true}).click();
  await checkout.getByRole("button",{name:"Next: Empty returns",exact:true}).waitFor();
  await checkout.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/Goldberg/})
    .getByText("₦110",{exact:true}).waitFor();
  console.log("PASS: signed paused wholesale line preserves ₦110, quantity and mode instead of retail ₦150; resume retains unsaved quote.");
}
