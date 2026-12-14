import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { verifyPausedReturnReceiptPostgrest } from "../docs/release-evidence/paused-return-recovery/verify-postgrest.mjs";

const base = "http://127.0.0.1:3000";
const api = "http://127.0.0.1:54321";
const dbUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const depot = "a7300000-0000-4000-9000-000000000001";
const mediumSku = "8c0fed6f-0241-4f32-b8fa-a35b16da2e69";
const where = `p.business_id='${depot}' AND p.catalogue_product_id='${mediumSku}'`;
const route = `${base}/businesses/${depot}/stock/receive`;
const readStock = sql => Number(sql(`select s.total_bottles from public.stock s join public.products p on (p.id,p.business_id)=(s.product_id,s.business_id) where ${where}`));

export async function verifyRepeatMediumBrowser({ page, sql, ownerClient, foreignClient, anonymousClient, otherDepot }) {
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
    "docs/release-evidence/candidate-depotflow-mixed-stock-purchase.sql",
    "supabase/tests/business-browser/verify_depotflow_mixed_stock_purchase.sql",
    "docs/release-evidence/candidate-owner-purchase-records.sql",
    "supabase/tests/business-browser/verify_owner_purchase_records.sql",
    "docs/release-evidence/candidate-first-big-ice-returned-sets.sql",
    "supabase/tests/business-browser/verify_first_big_ice_returned_sets.sql",
  ];
  async function probeFirstPurchaseOptions() {
    const names="private.first_catalogue_purchase_options(uuid),public.first_catalogue_purchase_options(uuid)";
    const catalog=()=>sql(`select string_agg(provolatile::text,'' order by oid)
      from pg_proc where oid in ('private.first_catalogue_purchase_options(uuid)'::regprocedure,
        'public.first_catalogue_purchase_options(uuid)'::regprocedure)`);
    assert.equal(catalog(),"vv","The base candidate must install both VOLATILE declarations itself");
    const stockFacts=()=>sql(`select jsonb_build_array(
      (select count(*) from public.products where business_id='${depot}'),
      (select count(*) from public.stock where business_id='${depot}'),
      (select coalesce(sum(total_bottles),0) from public.stock where business_id='${depot}'),
      (select count(*) from public.stock_movements where business_id='${depot}'))`);
    const before=stockFacts();
    const params={p_business_id:depot};
    const awaitOptions=async expected=>{
      let result;
      for(let i=0;i<30;i++){
        result=await ownerClient.rpc("first_catalogue_purchase_options",params);
        const code=result.error?.code;
        if(expected==="25006" && code===expected)return result;
        if(expected==="ok" && !result.error){assert.ok(Array.isArray(result.data));return result;}
        // The schema cache can briefly report the missing or preceding shape.
        if(code && code!=="PGRST202" && !(expected==="ok" && code==="25006"))assert.ifError(result.error);
        await delay(350);
      }
      assert.fail(`PostgREST did not observe purchase-options mode ${expected}: ${result?.error?.code??"ok"}`);
    };
    // Probe the candidate itself now, not the later sealed-pack file whose
    // compatibility ALTER would hide a broken initial declaration.
    const installed=await awaitOptions("ok");
    const setFixtureVolatility=mode=>{
      assert.ok(mode==="stable"||mode==="volatile");
      sql(names.split(",").map(name=>`alter function ${name} ${mode};`).join(" ")+" notify pgrst, 'reload schema'");
    };
    try {
      setFixtureVolatility("stable");
      const old=await awaitOptions("25006");
      assert.match(old.error.message,/FOR SHARE.*read.only|read.only.*FOR SHARE/i);
    } finally {
      setFixtureVolatility("volatile");
    }
    const restored=await awaitOptions("ok");
    assert.deepEqual(restored.data,installed.data);
    assert.equal(stockFacts(),before);
    console.log("PASS: signed PostgREST POST loads base first-purchase options before the sealed-pack repair; STABLE reproduces 25006, VOLATILE restores the same options without stock changes.");
  }
  for (const file of fixtureFiles) {
    execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", file], {stdio:"inherit"});
    if(file==="docs/release-evidence/candidate-first-catalogue-purchases.sql")await probeFirstPurchaseOptions();
  }
  execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", "depotflow_disposable_mixed_return_probe=1", "-f",
    "supabase/tests/business-browser/verify_mixed_empty_return_baseline.sql"], {stdio:"inherit"});
  execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", "depotflow_disposable_mixed_return_probe=1", "-f",
    "supabase/tests/business-browser/verify_guarded_mixed_empty_return_candidate.sql"], {stdio:"inherit"});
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
  assert.equal((await page.goto(`${base}/businesses/${depot}/stock`)).status(),200);
  assert.equal((await page.goto(route)).status(),200);
  await page.getByLabel("Cost per crate (₦)",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Full crates",{exact:true}).inputValue(),"1");
  assert.equal(await page.getByLabel("Cost per crate (₦)",{exact:true}).inputValue(),"18500");
  assert.deepEqual(await proof(40,poolBefore),initial,"A restored draft cannot write a purchase");
  console.log("PASS: Android regular purchase restores unsaved quantity/cost after visiting Stock, without a receipt or movement.");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  await page.getByRole("heading",{name:"Did you send empties?",exact:true}).waitFor();
  assert.equal(await page.getByLabel(/Full empties sent/).count(),0,"Do not show individual fields before a choice");
  await page.getByRole("button",{name:"None sent",exact:true}).click();
  await page.getByText(/No empties out/).waitFor();
  assert.deepEqual(await proof(40,poolBefore),initial,"A quick choice only prepares the review");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button",{name:"Sent 1 complete Nigerian Breweries set",exact:true}).click();
  await page.getByText("1 returned set out",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button",{name:"None sent",exact:true}).click();
  await page.getByText(/No empties out/).waitFor();
  assert.equal(await page.getByText("1 returned set out",{exact:true}).count(),0);
  assert.deepEqual(await proof(40,poolBefore),initial,"Changing the source on review must not spend empties");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button",{name:"Sent 1 complete Nigerian Breweries set",exact:true}).click();
  await page.getByText("1 returned set out",{exact:true}).waitFor();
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

  const gn = "e2258000-0000-4000-9000-000000000712";
  // Add exact counted empties to the disposable browser depot, not production.
  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
    insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
     values('${gn}','${depot}','Guinness 12 fixture','Guinness',12,'gn12',false);
    insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
     select '${depot}','${gn}',max(version),'gn12' from private.crate_reference_releases;
    insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
     values('${gn}','${depot}','Guinness 12 fixture',2);
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
    commit;`);
  const receiptDate=after[0].receivedOn;
  const poolIntake=await ownerClient.rpc("record_customer_empty_intake",{
    p_business_id:depot,p_customer_id:"a7300000-0000-4000-9000-000000000051",p_request_id:crypto.randomUUID(),
    p_business_date:receiptDate,p_complete:[{brewery:"GN",quantity:2}],p_bare:[],p_loose:[],p_credits:[]
  });
  assert.ifError(poolIntake.error);
  await page.getByRole("button",{name:"Record another purchase",exact:true}).click();
  await search.waitFor();
  await search.fill("Amstel Can");
  await drinks.getByRole("button",{name:/^Amstel Can.*24 per carton/i}).click();
  await page.getByRole("heading",{name:"Amstel Can",exact:true}).waitFor();
  await page.getByLabel("Cartons received",{exact:true}).fill("2");
  await page.getByLabel("Cost per carton (₦)",{exact:true}).fill("14000");
  assert.equal((await page.goto(`${base}/businesses/${depot}/stock`)).status(),200);
  assert.equal((await page.goto(route)).status(),200);
  await page.getByRole("heading",{name:"Amstel Can",exact:true}).waitFor();
  assert.equal(await page.getByLabel("Cartons received",{exact:true}).inputValue(),"2");
  assert.equal(await page.getByLabel("Cost per carton (₦)",{exact:true}).inputValue(),"14000");
  console.log("PASS: Android first catalogue purchase restores a carton draft, without submitting it.");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  // A new catalogue drink is not yet a stocked product; the draft must
  // restore it from today's catalogue so a mixed purchase is not dropped.
  assert.equal((await page.goto(`${base}/businesses/${depot}/stock`)).status(),200);
  assert.equal((await page.goto(route)).status(),200);
  await search.fill("Amstel Can");
  await drinks.getByRole("button",{name:/^Amstel Can.*added/i}).waitFor();
  assert.deepEqual(await proof(60,poolBefore-1),after,"Restoring a mixed purchase must not create a receipt");
  await search.fill("Big Ice");
  await drinks.getByRole("button",{name:/^Big Ice.*12 per crate/i}).click();
  await page.getByLabel("Full crates",{exact:true}).fill("1");
  await page.getByLabel("Cost per crate (₦)",{exact:true}).fill("16850");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  const stocked=prior.data.receipt.lines[0];
  assert.equal(sql(`select is_active from public.products where business_id='${depot}' and id='${stocked.productId}'`),"t");
  const activeStock=()=>Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${stocked.productId}'`));
  const stockedBefore=activeStock();
  await search.fill(stocked.name);
  await drinks.getByRole("button").filter({has:page.locator("strong").getByText(stocked.name,{exact:true})}).click();
  await page.getByLabel("Full crates",{exact:true}).fill("1");
  await page.getByLabel("Cost per crate (₦)",{exact:true}).fill("18500");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  await page.getByRole("button",{name:"Enter empties sent",exact:true}).click();
  const bigOut=page.getByLabel("Big Ice · Full empties sent",{exact:true});
  assert.equal(await bigOut.inputValue(),"");
  await page.getByRole("button",{name:"Review purchase",exact:true}).click();
  await page.getByRole("alert").getByText(/how many full empties went out for Big Ice/i).waitFor();
  await bigOut.fill("1");
  const stockedOut=page.getByLabel(stocked.name+" · Full empties sent",{exact:true});
  assert.equal(await stockedOut.inputValue(),"");
  await page.getByRole("button",{name:"Review purchase",exact:true}).click();
  await page.getByRole("alert").getByText("Enter how many full empties went out for "+stocked.name+".",{exact:true}).waitFor();
  assert.equal(await stockedOut.inputValue(),"","Blur must not assume any outgoing crates.");
  await stockedOut.fill("0");
  await page.getByRole("button",{name:"Use 1 complete set",exact:true}).click();
  await page.getByRole("button",{name:"Review purchase",exact:true}).click();
  await save.waitFor();
  assert.deepEqual(await proof(60,poolBefore-1),after,"Mixed review must not write a purchase");
  assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${gn}'`),"2");
  // Execute the signed save, but deliberately lose its HTTP response on this
  // disposable localhost page. Retry must reopen the committed receipt.
  let responseLost=false;
  const loseSaveResponse=async intercepted=>{
    if(intercepted.request().method()!=="POST"||!intercepted.request().headers()["next-action"])
      return intercepted.continue();
    const upstream=await intercepted.fetch();
    assert.ok(upstream.ok());
    responseLost=true;
    await intercepted.abort("failed");
  };
  await page.route(route,loseSaveResponse);
  await save.click();
  const retry=page.getByRole("button",{name:"Retry same purchase",exact:true});
  await retry.waitFor();
  assert.ok(responseLost,"Did not intercept the post-save response.");
  await page.unroute(route,loseSaveResponse);
  const recovered=await ownerClient.rpc("stock_delivery_attempt",{p_business_id:depot});
  assert.ifError(recovered.error);
  assert.equal(recovered.data?.receipt?.total,63350,"The first save must already have succeeded before retry.");
  await retry.click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const withCans=await proof(60,poolBefore-1);
  assert.equal(withCans.length,after.length+1);
  const mixed=withCans.find(r=>!after.some(prior=>prior.id===r.id));
  assert.equal(mixed.total,63350);
  assert.equal(mixed.lines.length,3);
  const cans=mixed.lines.find(l=>l.name==="Amstel Can");
  const ice=mixed.lines.find(l=>l.name==="Big Ice");
  assert.equal(cans.packKind,"carton_cans");
  assert.equal(ice.fullCratesOut,1);
  assert.equal(ice.breweryReturnsOut,1);
  assert.equal(ice.brewery,"GN");
  assert.equal(mixed.id,recovered.data.requestId);
  assert.equal(mixed.lines.find(l=>l.productId===stocked.productId).fullCratesOut,0);
  assert.equal(activeStock(),stockedBefore+stocked.bottlesPerCrate);
  assert.equal(sql(`select s.total_bottles from public.stock s join public.products p on p.id=s.product_id
        where p.id='${cans.productId}' and p.crate_type_id is null and p.purchase_only and not p.is_active`),"48");
  assert.equal(sql(`select s.total_bottles from public.stock s join public.products p on p.id=s.product_id
        where p.id='${ice.productId}' and p.crate_type_id='${gn}' and p.purchase_only and not p.is_active`),"12");
  await page.reload();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  assert.deepEqual(await proof(60,poolBefore-1),withCans,"Mixed purchase was duplicated on reload");
  const gnAfter=(await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot})).data?.returnedCrateStock?.GN??0;
  assert.equal(gnAfter,1,"The one declared complete Guinness return must be deducted once.");
  assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${gn}'`),"2");
  console.log("PASS: one Android purchase adds Big Ice, sealed Amstel and a stocked returnable; one declared complete Guinness return leaves once, and retry after a lost response recovers the same receipt.");
  const depotHome = `${base}/businesses/${depot}`;
  assert.equal((await page.goto(`${depotHome}/stock`)).status(),200);
  const stockItem=page.getByRole("list",{name:"Drinks on hand",exact:true})
    .getByRole("listitem").filter({has:page.getByRole("heading",{name:"Medium Heineken",exact:true})});
  await stockItem.getByRole("link",{name:"Set selling price for Medium Heineken",exact:true}).waitFor();
  assert.equal(readStock(sql),60,"An unpriced drink must still be in current stock.");
  assert.equal((await page.goto(depotHome)).status(),200);
  const attention=page.getByRole("region",{name:"Needs attention",exact:true});
  // This rehearsal signs in a new phone context. Seed only that exact signed-in
  // user's synthetic draft; the earlier checkout test separately covers real pause.
  await attention.getByRole("link",{name:/^Needs attention: Set selling prices/}).waitFor();
  const fixtureOwner=await ownerClient.auth.getUser();
  assert.ifError(fixtureOwner.error);
  const draftOwner=fixtureOwner.data.user?.id;
  assert.match(draftOwner??"",/^[a-f0-9-]{36}$/i);
  const draftKey="depotflow:depot-sale-drafts:v1:"+encodeURIComponent(draftOwner)+":"+encodeURIComponent(depot);
  await page.evaluate((key)=>{
    localStorage.setItem(key,JSON.stringify({version:2,active:null,paused:[{
      id:"attention-browser-fixture",pausedAt:new Date().toISOString(),
      draft:{step:"drinks",fraction:0,eighths:0,customerId:"fixture",editingId:"",crates:"0",bottles:"0",customerQuery:"",productQuery:"",lines:[]}
    }]}));
    window.dispatchEvent(new Event("depotflow-sale-drafts"));
  },draftKey);
  const quickPrice=attention.getByRole("link",{name:/^Set prices:/});
  await quickPrice.waitFor();
  const summary=attention.locator("summary");
  const stripBounds=await summary.boundingBox();
  const customerEmpties=page.getByRole("region",{name:"Quick actions",exact:true}).getByRole("link",{name:/^Return empties/});
  const returnPath=await customerEmpties.getAttribute("href");
  assert.equal(returnPath,`/businesses/${depot}/customers?task=receive-empties`);
  const customerReturn=await page.context().newPage();
  try {
    const writerCustomer = "a7300000-0000-4000-9000-000000000051";
    const writerCrate = "e2258000-0000-4000-9000-000000000112";
    const writerPage=`${depotHome}/customers/${writerCustomer}/returns/receive`;
    const recordLegacyReturn=async ({installed})=>{
      assert.equal((await customerReturn.goto(writerPage+"?mode=deposit")).status(),200);
      await customerReturn.getByText("A crate with all its empty bottles.",{exact:true}).waitFor();
      assert.equal(await customerReturn.getByRole("heading",{name:"What came back?",exact:true}).count(),0);
      assert.equal(await customerReturn.getByRole("link",{name:"Deposits",exact:true}).count(),0);
      const start=performance.now();
      assert.equal((await customerReturn.goto(writerPage)).status(),200);
      await customerReturn.getByText("A crate with all its empty bottles.",{exact:true}).waitFor();
      const readyMs=Math.round(performance.now()-start);
      const legacyCrateStock=()=>sql(`select coalesce(sum(quantity),0) from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${writerCrate}'`);
      const legacyBottleStock=()=>sql(`select coalesce(jsonb_object_agg(bottle_type,quantity),'{}'::jsonb) from public.empty_bottle_stock where business_id='${depot}'`);
      const gateOffStock=[legacyCrateStock(),legacyBottleStock()];
      const gateOffReceipts=Number(sql(`select count(*) from private.customer_empty_intake_receipts where business_id='${depot}' and customer_id='${writerCustomer}'`));
      const gateOffV2Receipts=installed?Number(sql(`select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'`)):null;
      const looseType=sql(`select bottle_type from public.products where business_id='${depot}' and bottles_returnable and bottle_type is not null order by bottle_type limit 1`);
      assert.ok(looseType,"Fixture requires a safe loose bottle type");
      const leftovers=customerReturn.locator("details").filter({has:customerReturn.getByText("Bare crates and loose bottles",{exact:true})});
      await leftovers.getByText("Bare crates and loose bottles",{exact:true}).click();
      await leftovers.getByLabel("Add crate type",{exact:true}).selectOption(writerCrate);
      await leftovers.getByRole("textbox",{name:/Synthetic regular NB repeat guard.*12 pockets/}).fill("1");
      await leftovers.getByLabel("Add bottle type",{exact:true}).selectOption(looseType);
      await leftovers.getByLabel(looseType,{exact:true}).fill("2");
      await customerReturn.getByRole("button",{name:"Review return",exact:true}).click();
      await customerReturn.getByText("Saves the return and credits any matched bottles. No sale or refund.",{exact:true}).waitFor();
      await customerReturn.getByRole("button",{name:"Record return",exact:true}).click();
      await customerReturn.getByRole("heading",{name:"Return recorded",exact:true}).waitFor();
      await customerReturn.getByText("No stock or money changed.",{exact:true}).waitFor();
      assert.deepEqual([legacyCrateStock(),legacyBottleStock()],gateOffStock);
      if(installed)assert.equal(Number(sql(`select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'`)),gateOffV2Receipts);
      assert.equal(Number(sql(`select count(*) from private.customer_empty_intake_receipts where business_id='${depot}' and customer_id='${writerCustomer}'`)),gateOffReceipts+1);
      const legacyReceipt=JSON.parse(sql(`select receipt from private.customer_empty_intake_receipts where business_id='${depot}' and customer_id='${writerCustomer}' order by recorded_at desc limit 1`));
      assert.deepEqual(legacyReceipt.bare,[{crateId:writerCrate,quantity:1}]);
      assert.deepEqual(legacyReceipt.loose,[{bottleType:looseType,quantity:2}]);
      assert.notEqual(legacyReceipt.stockPosted,true);
      console.log(`PASS: signed-in phone with v2 ${installed?"installed but disabled":"not installed (PGRST202)"} uses the old wording and saves one bare/loose receipt without moving stock. Disposable route ready in ${readyMs}ms.`);
    };
    assert.equal(sql("select to_regprocedure('public.can_record_customer_return_v2(uuid)') is null"),"t");
    const missingV2=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:depot});
    assert.equal(missingV2.error?.code,"PGRST202","Production-shaped fixture must start without the v2 RPC");
    const uppercaseCustomerPage=writerPage.replace(writerCustomer,writerCustomer.toUpperCase());
    assert.notEqual(uppercaseCustomerPage,writerPage);
    assert.equal((await customerReturn.goto(uppercaseCustomerPage)).status(),200);
    await customerReturn.getByText("A crate with all its empty bottles.",{exact:true}).waitFor();
    await recordLegacyReturn({installed:false});
    execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "docs/release-evidence/candidate-customer-return-v2.sql"], {stdio:"inherit"});
    execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", "depotflow_disposable_mixed_return_probe=1", "-f",
      "supabase/tests/business-browser/verify_customer_return_v2_gate.sql"], {stdio:"inherit"});
    execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f",
      "docs/release-evidence/paused-return-recovery/candidate-paused-return-receipt.sql"], {stdio:"inherit"});
    sql("notify pgrst, 'reload schema'");
    let dormantV2;
    for(let i=0;i<30;i++){
      dormantV2=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:depot});
      if(!dormantV2.error)break;
      assert.equal(dormantV2.error.code,"PGRST202","Unexpected error before PostgREST picks up the staged RPC");
      await delay(350);
    }
    assert.ifError(dormantV2?.error);
    assert.equal(dormantV2?.data,false,"Installed v2 must not enroll the synthetic depot");
    await recordLegacyReturn({installed:true});
    sql(`insert into private.customer_return_v2_gate values ('${depot}',true)`);
    assert.equal((await customerReturn.goto(base+returnPath)).status(),200);
    await customerReturn.getByText("Choose who brought the empties back. They don’t need an existing balance.",{exact:true}).waitFor();
    const returnsBefore=sql(`select count(*) from private.customer_empty_intake_receipts where business_id='${depot}'`);
    const emptiesBefore=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
    assert.ifError(emptiesBefore.error);
    const returnLink=customerReturn.getByRole("link",{name:/^Record return for /}).first();
    const sharedPage=await returnLink.getAttribute("href");
    assert.ok(sharedPage?.endsWith("/returns/receive"));
    await returnLink.click();
    await customerReturn.waitForURL(base+sharedPage);
    assert.equal(new URL(customerReturn.url()).searchParams.has("mode"),false);
    await customerReturn.getByLabel("Nigerian Breweries",{exact:true}).fill("3");
    assert.equal(new URL(customerReturn.url()).pathname,sharedPage);
    assert.equal(await customerReturn.getByRole("link",{name:"Recorded debt",exact:true}).count(),0);
    await customerReturn.getByRole("button",{name:"Review return",exact:true}).click();
    await customerReturn.getByRole("heading",{name:"Review return",exact:true}).waitFor();
    assert.match(await customerReturn.getByRole("list",{name:"Complete sets returned",exact:true}).innerText(),/Nigerian Breweries: 3 complete/);
    assert.equal(await customerReturn.getByRole("list",{name:"Bottles credited",exact:true}).count(),0);
    assert.equal(await customerReturn.getByText("Customer debt: no change.",{exact:true}).count(),1);
    assert.equal(await customerReturn.getByRole("group",{name:"Apply a return to the balance",exact:true}).count(),0);
    const peerReturn=await page.context().newPage();
    try {
      assert.equal((await peerReturn.goto(base+sharedPage)).status(),200);
      const returnCustomer=sharedPage.split("/").at(-3);
      assert.match(returnCustomer??"",/^[a-f0-9-]{36}$/i);
      const returnDraftKey=`depotflow:customer-empties-intake:${draftOwner}:${depot}:${returnCustomer}`;
      await peerReturn.evaluate(key=>{
        localStorage.setItem(key,JSON.stringify({requestId:"b7780000-0000-4000-8000-000000000001",date:"2026-12-14",version:2,
          plan:{complete:[{brewery:"NB",quantity:2}],bare:[],loose:[],credits:[]}}));
      },returnDraftKey);
      await customerReturn.getByRole("heading",{name:"Check return",exact:true}).waitFor();
      await peerReturn.evaluate(key=>localStorage.removeItem(key),returnDraftKey);
      await customerReturn.getByRole("button",{name:"Review return",exact:true}).waitFor();
      assert.equal(await customerReturn.getByRole("button",{name:"Record return",exact:true}).count(),0);
      assert.equal(await customerReturn.getByRole("heading",{name:"Review return",exact:true}).count(),0);
    } finally { await peerReturn.close(); }
    assert.equal(await customerReturn.getByLabel("Nigerian Breweries",{exact:true}).inputValue(),"3");
    await customerReturn.getByRole("button",{name:"Review return",exact:true}).click();
    await customerReturn.getByRole("heading",{name:"Review return",exact:true}).waitFor();
    await customerReturn.getByRole("button",{name:"Record return",exact:true}).waitFor();
    console.log("PASS: a signed tab drops its stale review after another tab claims and clears; explicit fresh review still works.");
    const [quietReturn,silentPeer]=await Promise.all([page.context().newPage(),page.context().newPage()]);
    try {
      const key=`depotflow:customer-empties-intake:${draftOwner}:${depot}:${sharedPage.split("/").at(-3)}`;
      // Register on this separate tab before the app mounts any storage
      // listeners. Suppress only the relevant notifications and count them
      // so this test cannot pass merely because a message had not arrived.
      await quietReturn.addInitScript(key=>{
        window.returnFixtureBlockedEvents=[];
        window.addEventListener("storage",event=>{
          if(event.key!==key&&event.key!==key+":claim-epoch")return;
          window.returnFixtureBlockedEvents.push({key:event.key,cleared:event.newValue===null});
          event.stopImmediatePropagation();
        });
      },key);
      assert.equal((await silentPeer.goto(base+sharedPage)).status(),200);
      assert.equal((await quietReturn.goto(base+sharedPage)).status(),200);
      await quietReturn.getByLabel("Nigerian Breweries",{exact:true}).fill("3");
      await quietReturn.getByRole("button",{name:"Review return",exact:true}).click();
      await quietReturn.getByRole("heading",{name:"Review return",exact:true}).waitFor();
      const staleSave=quietReturn.getByRole("button",{name:"Record return",exact:true});
      await staleSave.waitFor();
      await silentPeer.evaluate(key=>{
        localStorage.setItem(key+":claim-epoch","0123456789abcdef0123456789abcdef");
        localStorage.setItem(key,JSON.stringify({requestId:"b7780000-0000-4000-9000-000000000001",date:"2026-12-14",version:2,
          plan:{complete:[{brewery:"NB",quantity:2}],bare:[],loose:[],credits:[]}}));
        localStorage.removeItem(key);
      },key);
      await quietReturn.waitForFunction(key=>{
        const events=window.returnFixtureBlockedEvents;
        return events.some(item=>item.key===key&&!item.cleared)&&events.some(item=>item.key===key&&item.cleared)
          &&events.some(item=>item.key===key+":claim-epoch");
      },key);
      assert.equal(await quietReturn.getByRole("heading",{name:"Review return",exact:true}).count(),1,"The old Review must survive the suppressed events.");
      await staleSave.click();
      await quietReturn.getByText("Another tab started a return. Review these counts again before recording.",{exact:true}).waitFor();
      assert.equal(await quietReturn.evaluate(key=>localStorage.getItem(key),key),null);
      await quietReturn.getByRole("button",{name:"Review return",exact:true}).click();
      await quietReturn.getByRole("heading",{name:"Review return",exact:true}).waitFor();
      await staleSave.waitFor();
      console.log("PASS: a signed tab with storage events suppressed must still Review again after a settled peer claim; no request was sent.");
    } finally {await Promise.all([quietReturn.close(),silentPeer.close()]);}
    assert.equal((await customerReturn.goto(depotHome+"/stock/empties")).status(),200);
    assert.equal(await customerReturn.getByRole("link",{name:"Record returned crates",exact:true}).getAttribute("href"),returnPath);
    const emptiesAfter=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
    assert.ifError(emptiesAfter.error);
    assert.deepEqual(emptiesAfter.data.returnedCrateStock,emptiesBefore.data.returnedCrateStock);
    assert.equal(sql(`select count(*) from private.customer_empty_intake_receipts where business_id='${depot}'`),returnsBefore);
    console.log("PASS: Home and Stock share Return empties; enter counts first, review three unmatched sets without writing.");
    sql(`begin;
      alter table public.crate_obligations disable trigger legacy_scope_business_write;
      insert into public.crate_obligations(customer_id,crate_type_id,business_id,quantity)
      values('${writerCustomer}','${writerCrate}','${depot}',5)
      on conflict(customer_id,crate_type_id) do update set quantity=excluded.quantity;
      alter table public.crate_obligations enable trigger legacy_scope_business_write; commit;`);
    try {
      const activeV2=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:depot});
      assert.ifError(activeV2.error);
      assert.equal(activeV2.data,true,"Synthetic depot did not expose the v2 return capability");
      const visibleDebt=await ownerClient.from("crate_obligations").select("crate_type_id,quantity")
        .eq("business_id",depot).eq("customer_id",writerCustomer).eq("crate_type_id",writerCrate).maybeSingle();
      assert.ifError(visibleDebt.error);
      assert.equal(visibleDebt.data?.quantity,5,"Signed-in owner did not see exactly the synthetic crate balance");
      const stockBefore=Number(sql(`select coalesce((select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${writerCrate}'),0)`));
      const receiptsBefore=Number(sql(`select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'`));
      assert.equal((await customerReturn.goto(writerPage)).status(),200);
      await customerReturn.getByText("Bare crates and loose bottles",{exact:true}).click();
      await customerReturn.getByLabel("Add crate type",{exact:true}).selectOption(writerCrate);
      await customerReturn.getByRole("textbox",{name:/Synthetic regular NB repeat guard.*12 pockets/}).fill("4");
      await customerReturn.getByRole("button",{name:"Review return",exact:true}).click();
      const apply=customerReturn.getByRole("group",{name:"Apply crates to the balance",exact:true});
      await apply.waitFor();
      await apply.getByRole("combobox",{name:"Crate type",exact:true}).selectOption(writerCrate);
      await apply.getByLabel(/How many to apply/).fill("2");
      await customerReturn.getByText("Crates: 2 applied · 3 still owed.",{exact:true}).waitFor();
      await customerReturn.getByRole("button",{name:"Record return",exact:true}).click();
      const savedHeading=customerReturn.getByRole("heading",{name:"Return recorded",exact:true});
      await savedHeading.waitFor();
      const finalReceipt=savedHeading.locator("..");
      await finalReceipt.getByText("4 bare crates recorded.",{exact:true}).waitFor();
      await finalReceipt.getByText("2 crates applied · 3 still owed.",{exact:true}).waitFor();
      await finalReceipt.getByText("Returned empties added to stock. No money moved.",{exact:true}).waitFor();
      assert.equal(await finalReceipt.getByText("The customer’s balance did not change.",{exact:true}).count(),0);
      assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${writerCrate}'`)),stockBefore+4);
      assert.equal(Number(sql(`select quantity from public.crate_obligations where business_id='${depot}' and customer_id='${writerCustomer}' and crate_type_id='${writerCrate}'`)),3);
      assert.equal(Number(sql(`select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'`)),receiptsBefore+1);
      console.log("PASS: signed-in final return receipt confirms four recorded, two applied, three still owed, no money moved and no contradictory no-change copy.");
      // Read only the identity of the known synthetic UI save. The prior
      // held quantities and credits below are specified independently.
      const identity=JSON.parse(sql(`select jsonb_build_object('id',r.request_id,'date',r.business_date)
        from private.customer_empty_intake_receipts r join private.customer_return_v2_crate_credit k
          using(business_id,request_id)
        where r.business_id='${depot}' and r.customer_id='${writerCustomer}'
          and k.crate_id='${writerCrate}'
        order by r.recorded_at desc,r.request_id desc limit 1`));
      await verifyPausedReturnReceiptPostgrest({
        sql,ownerClient,foreignClient,anonymousClient,actorId:draftOwner,otherDepot,
        args:{
          p_business_id:depot,p_customer_id:writerCustomer,p_request_id:identity.id,p_business_date:identity.date,
          p_complete:[],p_bare:[{crateId:writerCrate,quantity:4}],p_loose:[],p_bottle_credits:[],
          p_crate_credit:{crateId:writerCrate,expectedOwed:5,quantity:2},
        },
      });
    } finally {
      sql(`update private.customer_return_v2_gate set enabled=false where business_id='${depot}'`);
    }
  } finally { await customerReturn.close(); }
  const quickActionsBounds=await page.getByRole("heading",{name:"Quick actions",exact:true}).boundingBox();
  assert.ok(stripBounds&&quickActionsBounds&&stripBounds.y<quickActionsBounds.y);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await summary.press("Enter");
  await attention.getByRole("link",{name:/Paused sales/}).waitFor();
  await summary.press("Enter");
  assert.equal(await attention.getByRole("link",{name:/Paused sales/}).count(),0);
  const priceTile=page.getByRole("region",{name:"Quick actions",exact:true}).getByRole("link",{name:/^Selling price/});
  assert.equal(await priceTile.getAttribute("href"),`/businesses/${depot}/prices/manage?pending=1`);
  assert.equal(await priceTile.getAttribute("href"),await quickPrice.getAttribute("href"));
  await priceTile.click();
  await page.getByRole("heading",{name:"Selling prices",exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("pending"),"1");
  await page.getByRole("button",{name:/^Needs price/}).and(page.locator('[aria-pressed="true"]')).waitFor();
  const priceItem=page.getByRole("list",{name:"Crate selling prices"}).getByRole("listitem").filter({hasText:"Medium Heineken"});
  const field=priceItem.getByRole("textbox",{name:/^New crate price \(₦\).*Medium Heineken/});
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

  assert.equal((await page.goto(`${depotHome}/records`)).status(),200);
  await page.getByRole("link",{name:"Purchases",exact:true}).click();
  await page.getByRole("heading",{name:"Purchases",exact:true}).waitFor();
  const history=page.getByLabel("Saved purchase receipts");
  const saved=history.locator("details").filter({hasText:mixed.id});
  await saved.locator("summary").click();
  await saved.getByText("Amstel Can",{exact:true}).waitFor();
  await saved.getByText("Big Ice",{exact:true}).waitFor();
  await saved.getByRole("list",{name:"Complete sets sent",exact:true})
    .getByRole("listitem").filter({hasText:/Guinness.*1 complete set out/}).waitFor();
  await saved.getByText("No full empties sent",{exact:true}).waitFor();
  assert.equal(await saved.getByText("Full empties not itemized on this receipt",{exact:true}).count(),0);
  assert.equal(await saved.getByText(`Reference: ${recovered.data.requestId}`,{exact:true}).count(),1);
  const oldRecorded=history.locator("details").filter({hasText:prior.data.requestId});
  await oldRecorded.locator("summary").click();
  await oldRecorded.getByText("Full empties not itemized on this receipt",{exact:true}).waitFor();
  assert.equal(await oldRecorded.getByText("No full empties sent",{exact:true}).count(),0);
  assert.deepEqual((await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot})).data.recent,withCans,
    "Viewing old and mixed receipts must not change the ledger.");
  console.log("PASS: one exact mixed receipt reopened in Android Records; older receipts distinguish unknown empties from zero.");

  // This is a genuinely new receipt, not another click on the previous save.
  // Big Ice is still unpriced and must not be made saleable by receiving it.
  await page.getByRole("link",{name:"Record purchase",exact:true}).click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  await page.getByRole("button",{name:"Record another purchase",exact:true}).click();
  await search.waitFor();
  await search.fill("Big Ice");
  await drinks.getByRole("button",{name:/^Big Ice.*12 per crate/i}).click();
  await page.getByLabel("Full crates",{exact:true}).fill("1");
  await page.getByLabel("Cost per crate (₦)",{exact:true}).fill("16900");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  await page.getByRole("button",{name:"Sent 1 complete Guinness set",exact:true}).click();
  await save.click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const again=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(again.error);
  assert.equal(again.data?.returnedCrateStock?.GN??0,0);
  const repeat=again.data.recent.find(r=>!withCans.some(before=>before.id===r.id));
  assert.ok(repeat && repeat.id!==mixed.id && repeat.total===16900);
  assert.equal(repeat.lines.length,1);
  assert.equal(repeat.lines[0].productId,ice.productId);
  assert.equal(repeat.lines[0].breweryReturnsOut,1);
  assert.deepEqual(again.data.recent.find(r=>r.id===mixed.id),mixed,"Repeat receipt must not modify the first.");
  assert.equal(sql(`select quantity from public.empty_crate_stock where crate_type_id='${gn}'`),"2");
  assert.equal(sql(`select s.total_bottles from public.stock s join public.products p on p.id=s.product_id
    where p.id='${ice.productId}' and p.purchase_only and not p.is_active and p.full_crate_price=0`),"24");
  await page.reload();
  const replay=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(replay.error);
  assert.deepEqual(replay.data.recent,again.data.recent,"Reload must not create another receipt.");
  console.log("PASS: a second actual Big Ice receipt spends one complete return without enabling sales or changing exact crates.");
  // More drinks came in than the owner actually exchanged. Count the pooled
  // empties by brewery, without making the owner allocate them to drinks.
  const extraGuinness=await ownerClient.rpc("record_customer_empty_intake",{
    p_business_id:depot,p_customer_id:"a7300000-0000-4000-9000-000000000051",p_request_id:crypto.randomUUID(),
    p_business_date:receiptDate,p_complete:[{brewery:"GN",quantity:2}],p_bare:[],p_loose:[],p_credits:[]
  });
  assert.ifError(extraGuinness.error);
  const beforeGroups=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(beforeGroups.error);
  assert.equal(beforeGroups.data.returnedCrateStock.GN,2);
  const exactCounts=()=>sql(`select coalesce(json_agg(to_jsonb(s) order by s.crate_type_id),'[]')
    from public.empty_crate_stock s where s.business_id='${depot}'`);
  const exactBefore=exactCounts();
  await page.getByRole("button",{name:"Record another purchase",exact:true}).click();
  await search.waitFor();
  for(const [name,qty,cost] of [["Medium Heineken","3","18600"],["Big Ice","2","17000"]]){
    await search.fill(name);
    await drinks.getByRole("button",{name:new RegExp("^"+name+".*per crate","i")}).click();
    await page.getByLabel("Full crates",{exact:true}).fill(qty);
    await page.getByLabel("Cost per crate (₦)",{exact:true}).fill(cost);
    await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  }
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  await page.getByText("Count complete sets by brewery",{exact:true}).click();
  assert.equal(await page.getByLabel(/Full empties sent/).count(),0);
  await page.getByLabel("Nigerian Breweries complete sets sent",{exact:true}).fill("2");
  await page.getByLabel("Guinness complete sets sent",{exact:true}).fill("1");
  await page.getByRole("button",{name:"Review sets sent",exact:true}).click();
  const aggregate=page.getByRole("list",{name:"Complete sets sent",exact:true});
  await aggregate.getByRole("listitem").filter({hasText:/Nigerian Breweries.*2 complete sets out/}).waitFor();
  await aggregate.getByRole("listitem").filter({hasText:/Guinness.*1 complete set out/}).waitFor();
  assert.deepEqual((await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot})).data.recent,
    beforeGroups.data.recent,"Review must not save two-brewery stock.");
  await save.click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const afterGroups=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(afterGroups.error);
  assert.ok(beforeGroups.data.returnedCrateStock.NB>=2,"The fixture must have returned NB sets before the purchase");
  assert.equal(afterGroups.data.returnedCrateStock.NB??0,beforeGroups.data.returnedCrateStock.NB-2);
  assert.equal(afterGroups.data.returnedCrateStock.GN,1);
  assert.equal(exactCounts(),exactBefore,"Pooled counts must not spend identified crates.");
  assert.equal(readStock(sql),120);
  assert.equal(sql(`select total_bottles from public.stock where product_id='${ice.productId}'`),"48");
  const grouped=afterGroups.data.recent.find(r=>!beforeGroups.data.recent.some(old=>old.id===r.id));
  assert.ok(grouped&&grouped.total===89800&&grouped.lines.length===2);
  assert.deepEqual(grouped.lines.map(line=>[line.brewery,line.breweryReturnsOut]).sort(),[["GN",1],["NB",2]]);
  await page.reload();
  assert.deepEqual((await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot})).data.recent,
    afterGroups.data.recent,"Reload must not post the two-brewery purchase again.");
  const onReceipt=page.getByRole("status").getByRole("list",{name:"Complete sets sent",exact:true});
  await page.getByRole("status").locator("details > summary").click();
  await onReceipt.getByRole("listitem").filter({hasText:/Nigerian Breweries.*2 complete sets out/}).waitFor();
  assert.equal(await onReceipt.getByRole("listitem").count(),2);
  assert.equal((await page.goto(`${depotHome}/records`)).status(),200);
  await page.getByRole("link",{name:"Purchases",exact:true}).click();
  const recorded=page.getByLabel("Saved purchase receipts").locator("details").filter({hasText:grouped.id});
  await recorded.locator("summary").click();
  const outgoing=recorded.getByRole("list",{name:"Complete sets sent",exact:true});
  await outgoing.getByRole("listitem").filter({hasText:/Nigerian Breweries.*2 complete sets out/}).waitFor();
  await outgoing.getByRole("listitem").filter({hasText:/Guinness.*1 complete set out/}).waitFor();
  assert.equal(await outgoing.getByRole("listitem").count(),2);
  assert.equal(await recorded.getByText(/returned sets used|matching full empt/).count(),0);
  assert.deepEqual((await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot})).data.recent,
    afterGroups.data.recent,"Reopening Records must not rewrite the receipt.");
  console.log("PASS: Android saves actual partial counts for two breweries as one receipt without using identified crates.");

  await page.getByRole("link",{name:"Record purchase",exact:true}).click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  await page.getByRole("button",{name:"Record another purchase",exact:true}).click();
  await search.waitFor();
  await search.fill("Medium Heineken");
  await drinks.getByRole("button",{name:/^Medium Heineken.*20 per crate/i}).click();
  await page.getByLabel("Full crates",{exact:true}).fill("1");
  await page.getByLabel("Cost per crate (₦)",{exact:true}).fill("18700");
  await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
  await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
  await page.getByRole("button",{name:"None sent",exact:true}).click();
  await page.getByText(/crates? in · No empties out$/).waitFor();
  await save.click();
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const noOut=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});
  assert.ifError(noOut.error);
  assert.deepEqual(noOut.data.returnedCrateStock,afterGroups.data.returnedCrateStock);
  assert.equal(exactCounts(),exactBefore);
  assert.equal(readStock(sql),140);
  const newNone=noOut.data.recent.find(r=>!afterGroups.data.recent.some(old=>old.id===r.id));
  assert.ok(newNone&&newNone.lines.length===1&&newNone.lines[0].fullCratesOut===0);
  console.log("PASS: None sent saves a full-crate purchase without deducting any empties.");


}
