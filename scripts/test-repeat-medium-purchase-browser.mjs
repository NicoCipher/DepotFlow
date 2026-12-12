import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const base = "http://127.0.0.1:3000";
const api = "http://127.0.0.1:54321";
const dbUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const depot = "a7300000-0000-4000-9000-000000000001";
const mediumSku = "8c0fed6f-0241-4f32-b8fa-a35b16da2e69";
const where = `p.business_id='${depot}' AND p.catalogue_product_id='${mediumSku}'`;
const route = `${base}/businesses/${depot}/stock/receive`;
const readStock = sql => Number(sql(`select s.total_bottles from public.stock s join public.products p on (p.id,p.business_id)=(s.product_id,s.business_id) where ${where}`));

export async function verifyRepeatMediumBrowser({ page, sql, ownerClient }) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE, "I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY, "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, api);
  assert.equal(process.env.API_URL, api);
  assert.equal(process.env.DB_URL, dbUrl);
  const fixtureFiles = [
    ...[
      "customer-empty-intake", "fix-empty-intake-grouping",
      "brewery-surplus-empty-stock", "owner-agreed-empty-settlement",
      "brewery-returns-purchases", "opening-brewery-stock-carry-forward",
      "first-catalogue-purchases", "first-catalogue-linked-returns",
      "first-medium-nb-pool-purchase", "repeat-medium-nb-purchases", "depotflow-sealed-pack-purchases",
    ].map(name => `docs/release-evidence/candidate-${name}.sql`),
    "supabase/tests/business-browser/seed_repeat_medium_purchase_browser.sql",
    "supabase/tests/business-browser/verify_depotflow_sealed_pack_purchases.sql",
    "docs/release-evidence/candidate-owner-depot-crate-selling-prices.sql",
    "docs/release-evidence/candidate-owner-first-crate-price.sql",
    "docs/release-evidence/candidate-depotflow-first-purchase-shared-crate.sql",
    "supabase/tests/business-browser/verify_new_depot_first_purchase_shared_crate.sql",
  ];
  for (const file of fixtureFiles) {
    execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", file], {stdio:"inherit"});
  }
  sql("notify pgrst, 'reload schema'");
  let poolBefore;
  for (let i=0; i<15; i++) {
    const read = await ownerClient.rpc("stock_delivery_overview", {p_business_id:depot});
    assert.ifError(read.error);
    if (Number.isInteger(read.data?.returnedCrateStock?.NB) && read.data.recent?.some(r => r.total===36700)) {
      poolBefore = read.data.returnedCrateStock.NB;
      break;
    }
    await delay(350);
  }
  assert.ok(Number.isInteger(poolBefore) && poolBefore>=3, "Missing the committed first purchase or NB pool");
  const proof = async (bottles, pool) => {
    assert.equal(readStock(sql), bottles);
    const current = await ownerClient.rpc("stock_delivery_overview", {p_business_id:depot});
    assert.ifError(current.error);
    assert.equal(current.data?.businessId, depot);
    assert.equal(current.data?.returnedCrateStock?.NB, pool);
    assert.equal(sql(`select p.purchase_only and not p.is_active from public.products p where ${where}`), "t");
    return current.data.recent;
  };
  const initial = await proof(40, poolBefore);
  let choices;
  for (let i=0;i<15;i++){
    choices=await ownerClient.rpc("first_catalogue_purchase_options",{p_business_id:depot});
    if (Array.isArray(choices.data) && choices.data.filter(row=>row.packKind&&row.ready).length===10) break;
    await delay(350);
  }
  assert.ifError(choices?.error);
  assert.equal(choices?.data?.filter(row=>row.packKind&&row.ready).length,10,"The shared options must expose all verified sealed packs to the owner");
  assert.ok(initial.some(r => r.total===36700 && r.lines.some(l => l.breweryReturnsOut===2)));
  assert.equal((await page.goto(route)).status(), 200);
  assert.equal(new URL(page.url()).origin, base);
  await page.getByRole("heading", {name:"Record purchase",exact:true}).waitFor();
  // The ordinary purchase earlier in this job left a saved recovery entry.
  // Close it through the owner UI, not a SQL reset or an unsafe retry.
  const prior = await ownerClient.rpc("stock_delivery_attempt", {p_business_id:depot});
  assert.ifError(prior.error);
  assert.ok(prior.data?.receipt?.total === 8200 &&
    initial.some(r => r.id === prior.data.requestId && r.total === 8200),
    "Expected the existing signed-in ordinary purchase receipt before opening a new purchase");
  await page.getByRole("heading", {name:"Purchase saved",exact:true}).waitFor({timeout:10000});
  const search = page.getByRole("searchbox", {name:"Find a drink",exact:true});
  await page.getByRole("button", {name:"Record another purchase",exact:true}).click();
  try {
    await search.waitFor({timeout:10000});
  } catch (error) {
    const heading = (await page.getByRole("heading").allTextContents()).join(" | ");
    throw new Error("Purchase picker did not open after closing the saved receipt. Headings: "+heading,{cause:error});
  }
  const cleared = await ownerClient.rpc("stock_delivery_attempt", {p_business_id:depot});
  assert.ifError(cleared.error);
  assert.equal(cleared.data,null,"Closing the saved receipt should only dismiss its recovery entry");
  assert.deepEqual(await proof(40,poolBefore),initial,"Opening a new purchase must not change receipts or stock");
  const drinks = page.getByRole("list",{name:"Drinks available for purchase",exact:true});
  await search.fill("Life");
  await drinks.getByRole("button",{name:/^Life.*12 per crate/i}).click();
  await page.getByRole("heading",{name:"Life",exact:true}).waitFor();
  await page.getByRole("button",{name:"Back to drinks",exact:true}).click();
  await search.fill("4th Street");
  const unavailable = page.getByRole("list",{name:"Drinks unavailable for purchase",exact:true});
  await unavailable.locator("strong").getByText("4th Street",{exact:true}).waitFor();
  assert.equal(await drinks.getByRole("button",{name:/4th Street/i}).count(),0);
  assert.deepEqual(await proof(40,poolBefore),initial,"Inspecting catalogue availability must not change stock or receipts");
  await search.fill("Medium Heineken");
  await drinks.getByRole("button",{name:/Medium Heineken.*20 per crate/i}).click();
  await page.getByLabel("Full crates",{exact:true}).fill("1");
  await page.getByLabel("Cost per crate (₦)",{exact:true}).fill("18500");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  const sent=page.getByLabel("Medium Heineken · Full empties sent",{exact:true});
  await sent.waitFor();
  assert.equal(await sent.inputValue(),"0");
  await page.getByRole("button",{name:"Use 1 complete NB set",exact:true}).click();
  await page.getByText("1 complete sets out",{exact:true}).waitFor();
  assert.equal(await sent.inputValue(),"1");
  await page.getByRole("button",{name:"Review purchase",exact:true}).click();
  const save=page.getByRole("button",{name:"Save purchase",exact:true});
  await save.waitFor();
  assert.deepEqual(await proof(40,poolBefore),initial,"Review must not write a purchase");
  await save.click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const after=await proof(60,poolBefore-1);
  const beforeIds=new Set(initial.map(x=>x.id));
  const added=after.filter(x=>!beforeIds.has(x.id));
  assert.equal(added.length,1);
  assert.equal(added[0].total,18500);
  assert.equal(added[0].lines.length,1);
  assert.equal(added[0].lines[0].name,"Medium Heineken");
  assert.equal(added[0].lines[0].breweryReturnsOut,1);
  assert.equal(added[0].lines[0].bottlesPerCrate,20);
  assert.ok(after.some(x=>x.total===36700 && beforeIds.has(x.id)),"First receipt was overwritten");
  await page.reload();
  assert.deepEqual(await proof(60,poolBefore-1),after,"Reload must not post the purchase a second time");
  console.log("PASS: real Android-sized repeat Medium purchase creates exactly one receipt, adds 20 bottles, debits one NB set, and preserves the first receipt.");

  await page.getByRole("button",{name:"Record another purchase",exact:true}).click();
  await search.waitFor();
  await search.fill("Amstel Can");
  await drinks.getByRole("button",{name:/^Amstel Can.*24 per carton/i}).click();
  await page.getByRole("heading",{name:"Amstel Can",exact:true}).waitFor();
  assert.equal(await page.getByRole("group",{name:"What went out?"}).count(),0);
  await page.getByLabel("Cartons received",{exact:true}).fill("2");
  await page.getByLabel("Cost per carton (₦)",{exact:true}).fill("14000");
  await page.getByRole("button",{name:"Review purchase",exact:true}).click();
  await page.getByText(/2 cartons · 48 cans/).waitFor();
  assert.deepEqual(await proof(60,poolBefore-1),after,"Sealed-pack review must not write a purchase");
  await page.getByRole("button",{name:"Save purchase",exact:true}).click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  await page.getByText(/48 cans of Amstel Can added/).waitFor();
  const withCans=await proof(60,poolBefore-1);
  assert.equal(withCans.length,after.length+1);
  const canReceipt=withCans.find(r=>!after.some(prior=>prior.id===r.id));
  assert.equal(canReceipt.total,28000);
  assert.equal(canReceipt.lines[0].packKind,"carton_cans");
  assert.equal(sql(`select s.total_bottles from public.stock s join public.products p on p.id=s.product_id
        where p.id='${canReceipt.lines[0].productId}' and p.crate_type_id is null and p.purchase_only and not p.is_active`),"48");
  await page.reload();
  assert.deepEqual(await proof(60,poolBefore-1),withCans,"Sealed purchase was duplicated on reload");
  console.log("PASS: real Android-sized first sealed Amstel purchase writes one receipt, adds 48 cans and uses zero empties.");
  const depotHome = `${base}/businesses/${depot}`;
  assert.equal((await page.goto(`${depotHome}/stock`)).status(),200);
  const stockItem=page.getByRole("list",{name:"Drinks on hand",exact:true})
    .getByRole("listitem").filter({has:page.getByRole("heading",{name:"Medium Heineken",exact:true})});
  await stockItem.getByRole("link",{name:"Set selling price for Medium Heineken",exact:true}).waitFor();
  assert.equal(readStock(sql),60,"An unpriced drink must still be in current stock.");
  assert.equal((await page.goto(depotHome)).status(),200);
  const attention=page.getByRole("region",{name:"Needs attention",exact:true});
  await page.evaluate((depotId)=>{
    // Existing signed-in CI fixture only; no sale or production data.
    const owner=Object.keys(localStorage).find(key=>key.startsWith("depotflow:depot-sale-drafts:v1:")&&key.endsWith(":"+depotId));
    if(!owner)throw new Error("Original checkout did not leave its typed draft key");
    localStorage.setItem(owner,JSON.stringify({version:2,active:null,paused:[{
      id:"attention-browser-fixture",pausedAt:"2026-12-12T10:00:00Z",
      draft:{step:"drinks",fraction:0,eighths:0,customerId:"fixture",editingId:"",crates:"0",bottles:"0",customerQuery:"",productQuery:"",lines:[]}
    }]}));
    window.dispatchEvent(new Event("depotflow-sale-drafts"));
  },depot);
  const quickPrice=attention.getByRole("link",{name:/^Set prices:/});
  await quickPrice.waitFor();
  const summary=attention.locator("summary");
  assert.ok((await summary.boundingBox()).y < (await page.getByRole("heading",{name:"Quick actions",exact:true}).boundingBox()).y);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await summary.press("Enter");
  await attention.getByRole("link",{name:/Paused sales/}).waitFor();
  await summary.press("Enter");
  assert.equal(await attention.getByRole("link",{name:/Paused sales/}).count(),0);
  await quickPrice.click();
  await page.getByRole("heading",{name:"Set selling prices",exact:true}).waitFor();
  const priceItem=page.getByRole("listitem").filter({hasText:"Medium Heineken"});
  const field=priceItem.getByLabel("New crate price (₦)",{exact:true});
  if (!(await field.isVisible())) await priceItem.locator("summary").click();
  await field.fill("19000");
  await priceItem.getByRole("button",{name:"Save price",exact:true}).click();
  await page.getByText("Selling price saved.",{exact:true}).waitFor();
  assert.equal(await priceItem.count(),0,"Saving the first price should remove the item from attention.");
  assert.equal(sql(`select p.is_active and not p.purchase_only and p.full_crate_price=19000 from public.products p where ${where}`),"t");
  const afterPrice=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(afterPrice.error);
  assert.deepEqual(afterPrice.data.recent,withCans,"Setting the selling price changed existing receipts.");
  assert.equal(readStock(sql),60,"Setting the selling price changed physical stock.");
  console.log("PASS: Android Home links to first selling price; unpriced Stock is visible; saving clears notice without changing stock or receipts.");

}
