import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";

// Only invoked at the end of the existing signed disposable purchase suite.
export async function verifyTigerSharedCartBrowser({page,sql,ownerClient,foreignClient,receiptDate}) {
  const base="http://127.0.0.1:3000", api="http://127.0.0.1:54321";
  const dbUrl="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  const depot="a7300000-0000-4000-9000-000000000001";
  const tigerSku="2293e9e3-f9a3-4216-940d-07a644710868";
  const radlerSku="d750a597-8323-4af7-b9dc-7067bdd8c346";
  const tigerCrate="e1322000-0000-4000-9000-000000000110";
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  assert.equal(process.env.API_URL,api);
  assert.equal(process.env.DB_URL,dbUrl);
  assert.equal(new URL(page.url()).origin,base);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(receiptDate));
  assert.equal(sql(`select enabled and business_id='${depot}' from private.full_checkout_pilot where singleton`),"t");
  assert.equal(sql(`select count(*) from public.product_catalogue where (id='${tigerSku}' and name='Tiger' and manufacturer='NB') or (id='${radlerSku}' and name='Radler' and manufacturer='NB')`),"2");
  assert.equal(sql(`select count(*) from private.depot_crate_reference_links where business_id='${depot}' and crate_code='nb-radler20'`),"0");
  assert.equal(sql(`select count(*) from public.products p join public.product_catalogue c on c.id=p.catalogue_product_id where p.business_id='${depot}' and c.name in ('Tiger','Radler','Desperados')`),"0");
  execFileSync("psql",[dbUrl,"-X","-q","-v","ON_ERROR_STOP=1","-f","docs/release-evidence/candidate-tiger-purchase-identity.sql"],{stdio:"inherit"});
  // The signed CI setup replaces the fixture owners with genuine local
  // GoTrue accounts. Bind the rollback-only SQL to those exact identities;
  // never restore a membership or skip the foreign-owner denial.
  const [ownerIdentity,foreignIdentity]=await Promise.all([ownerClient.auth.getUser(),foreignClient.auth.getUser()]);
  assert.ifError(ownerIdentity.error);assert.ifError(foreignIdentity.error);
  const ownerId=ownerIdentity.data.user?.id,foreignId=foreignIdentity.data.user?.id;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  assert.ok(uuid.test(ownerId??"")&&uuid.test(foreignId??"")&&ownerId!==foreignId);
  assert.equal(sql(`select count(*) from private.business_memberships where business_id='${depot}' and user_id='${ownerId}' and status='active' and member_kind='owner'`),"1");
  assert.equal(sql(`select count(*) from private.business_memberships where business_id='${depot}' and user_id='${foreignId}' and status='active'`),"0");
  let nativeFixture=readFileSync("supabase/tests/business-browser/verify_tiger_shared_cart_purchase.sql","utf8");
  for(const [original,replacement] of [["a7300000-0000-4000-8000-000000000002",ownerId],["a7300000-0000-4000-8000-000000000003",foreignId]]){
    assert.equal(nativeFixture.split(original).length,2);
    nativeFixture=nativeFixture.replace(original,replacement);
  }
  assert.match(nativeFixture,/\nrollback;\s*$/);
  execFileSync("psql",[dbUrl,"-X","-q","-v","ON_ERROR_STOP=1","-f","-"],{input:nativeFixture,stdio:["pipe","inherit","inherit"]});
  execFileSync("psql",[dbUrl,"-X","-q","-v","ON_ERROR_STOP=1","-f","supabase/tests/business-browser/seed_tiger_shared_cart_browser.sql"],{stdio:"inherit"});
  sql("notify pgrst, 'reload schema'");
  const snapshot=async()=>{const r=await ownerClient.rpc("stock_delivery_overview",{p_business_id:depot});assert.ifError(r.error);return r.data;};
  const inventory=async()=>{const x=await snapshot();return {recent:x.recent,returnedCrateStock:x.returnedCrateStock};};
  let options;
  for(let i=0;i<15;i++){
    options=await ownerClient.rpc("first_catalogue_purchase_options",{p_business_id:depot});
    if(!options.error&&options.data?.some(x=>x.id===tigerSku&&x.ready))break;
    await delay(350);
  }
  assert.ifError(options?.error);
  const option=options.data.find(x=>x.id===tigerSku);
  assert.ok(option&&option.ready&&!option.alreadySetUp&&option.units===20&&option.plannedCrateId===tigerCrate&&option.plannedEmptyCount===2);
  assert.ok(!option.plannedTigerNb&&!option.plannedGuinnessSets);
  assert.match(option.plannedProductId,/^[0-9a-f-]{36}$/);
  const pool=await snapshot();
  if(!(pool.returnedCrateStock.NB>0)){
    const r=await ownerClient.rpc("record_customer_empty_intake",{p_business_id:depot,p_customer_id:"a7300000-0000-4000-9000-000000000051",p_request_id:crypto.randomUUID(),p_business_date:receiptDate,p_complete:[{brewery:"NB",quantity:1}],p_bare:[],p_loose:[],p_credits:[]});
    assert.ifError(r.error);
  }
  const tigerRead=()=>sql(`select coalesce((select s.total_bottles from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id) where p.business_id='${depot}' and p.catalogue_product_id='${tigerSku}'),0)`);
  const crateRead=()=>sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${tigerCrate}'`);
  const otherDrinks=()=>sql(`select jsonb_agg(jsonb_build_array(p.id,p.bottle_type,p.crate_type_id,s.total_bottles) order by p.id) from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id) where p.business_id='${depot}' and p.id in ('e1322000-0000-4000-9000-000000000114','e1322000-0000-4000-9000-000000000115')`);
  const crateNum=()=>sql(`select count(*) from public.crate_types where business_id='${depot}'`);
  const initialTiger=await inventory(), distinct=otherDrinks(), crates=crateNum();
  assert.equal(tigerRead(),"0");assert.equal(crateRead(),"2");assert.ok(initialTiger.returnedCrateStock.NB>0);
  const foreignTiger=await foreignClient.rpc("first_catalogue_purchase_options",{p_business_id:depot});
  assert.ok(foreignTiger.error||foreignTiger.data===null||!foreignTiger.data.some(x=>x.id===tigerSku&&x.ready));
  const search=page.getByRole("searchbox",{name:"Find a drink",exact:true}), drinks=page.getByRole("list",{name:"Drinks available for purchase",exact:true}), save=page.getByRole("button",{name:"Save purchase",exact:true});
  const route=`${base}/businesses/${depot}/stock/receive`;
  assert.equal((await page.goto(route)).status(),200);
  await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
  const createTiger=async(cost,bottles,remaining,previous)=>{
    await page.getByRole("button",{name:"Record another purchase",exact:true}).click();await search.waitFor();
    await search.fill("Tiger");await drinks.getByRole("button",{name:/^Tiger.*20 per crate/i}).click();
    await page.getByLabel("Full crates",{exact:true}).fill("1");
    await page.getByLabel("Cost per crate (₦)",{exact:true}).fill(String(cost));
    await page.getByRole("button",{name:"Add to purchase",exact:true}).click();
    await page.getByRole("button",{name:"Next: Empties",exact:true}).click();
    await page.getByRole("heading",{name:"Did you send empties?",exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Sent 1 complete Nigerian Breweries set",exact:true}).count(),0);
    assert.equal(await page.getByText("Count complete sets by brewery",{exact:true}).count(),0);
    await page.getByRole("button",{name:"Enter empties sent",exact:true}).click();
    await page.getByLabel("Tiger · Full empties sent",{exact:true}).fill("1");
    assert.equal(await page.getByRole("button",{name:"Use 1 complete NB set",exact:true}).count(),0);
    assert.equal(await page.getByLabel(/Tiger: complete brewery sets sent/).count(),0);
    const exchange=page.getByRole("list",{name:"Full crate exchanges",exact:true}).getByRole("listitem").filter({hasText:"Synthetic Radler 20"});
    await exchange.getByText("1 out",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Review purchase",exact:true}).click();await save.waitFor();
    assert.equal(tigerRead(),String(bottles-20));assert.equal(crateRead(),String(remaining+1));assert.deepEqual(await inventory(),previous);
    await save.click();await page.getByRole("heading",{name:"Purchase saved",exact:true}).waitFor();
    const latest=await inventory();const receipt=latest.recent.find(r=>!previous.recent.some(old=>old.id===r.id));
    assert.ok(receipt&&receipt.total===cost&&receipt.lines.length===1);
    const line=receipt.lines[0];assert.equal(line.name,"Tiger");assert.equal(line.bottlesPerCrate,20);assert.equal(line.fullCratesOut,1);assert.equal(line.breweryReturnsOut??0,0);assert.equal(line.alternateCratesOut??0,0);
    assert.equal(sql(`select p.purchase_only and not p.is_active and p.bottle_type='Tiger' and p.crate_type_id='${tigerCrate}'::uuid from public.products p where p.business_id='${depot}' and p.catalogue_product_id='${tigerSku}'`),"t");
    assert.equal(tigerRead(),String(bottles));assert.equal(crateRead(),String(remaining));assert.equal(otherDrinks(),distinct);assert.equal(crateNum(),crates);assert.deepEqual(latest.returnedCrateStock,initialTiger.returnedCrateStock);
    const savedAttempt=await ownerClient.rpc("stock_delivery_attempt",{p_business_id:depot});assert.ifError(savedAttempt.error);assert.equal(savedAttempt.data.requestId,receipt.id);
    const retried=await ownerClient.rpc("commit_stock_delivery_attempt",{p_business_id:depot,p_request_id:receipt.id});assert.ifError(retried.error);assert.deepEqual(retried.data,savedAttempt.data.receipt);
    await page.reload();assert.deepEqual(await inventory(),latest);assert.equal(tigerRead(),String(bottles));return latest;
  };
  const firstTiger=await createTiger(15500,20,1,initialTiger);
  await createTiger(15600,40,0,firstTiger);
  console.log("PASS: signed Tiger shared cart first/repeat exact crate, distinct bottles and no pool exchange.");
}
