// Standalone lane after seed-full-checkout-ci.mjs, on a fresh disposable
// Supabase stack. Do not run beside the general checkout fixture on its DB.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const env=process.env;
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const api="http://127.0.0.1:54321",app="http://127.0.0.1:3000";
assert.equal(env.GITHUB_ACTIONS,"true");
assert.equal(env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(env.DEPOTFLOW_ISSUED_CRATE_E2E_WRITE,"I_VERIFY_SYNTHETIC_CRATE_SALE_ONLY");
assert.equal(env.DB_URL,db);
assert.equal(env.API_URL,api);
assert.equal(env.NEXT_PUBLIC_SUPABASE_URL,api);
assert.equal(env.NEXT_PUBLIC_SITE_URL,app);
assert.match(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,/^sb_publishable_/);
assert.ok(env.SECRET_KEY??env.SERVICE_ROLE_KEY,"Missing disposable Auth admin key");
const sql=statement=>execFileSync("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1","-c",statement],{encoding:"utf8",timeout:30000}).trim();
assert.match(sql("show server_version"),/^17\./);

const depot="a7410000-0000-4000-9000-000000000001";
const customer="a7410000-0000-4000-9000-000000000051";
const crateA="a7410000-0000-4000-9000-000000000031",crateB="a7410000-0000-4000-9000-000000000032";
const drinkA="a7410000-0000-4000-9000-000000000041",drinkB="a7410000-0000-4000-9000-000000000042";
assert.equal(sql(`select count(*) from private.businesses where id='${depot}'`),"0","Use a fresh fixture database");
const admin=createClient(api,env.SECRET_KEY??env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const email="issued-crate-"+randomUUID()+"@example.test",password=randomUUID()+"!Ab9";
const signup=sql("select enabled from private.business_auth_signup_gate where singleton");
assert.match(signup,/^[tf]$/);
let owner;
try{
  sql("update private.business_auth_signup_gate set enabled=true where singleton");
  const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
  assert.ifError(error);
  owner=data.user.id;
  assert.match(owner,/^[0-9a-f-]{36}$/);
}finally{
  sql("update private.business_auth_signup_gate set enabled="+(signup==="t"?"true":"false")+" where singleton");
}
const candidates=["optional-deposit","owe-empties-for-sale","gate-empties-settlement","unpaid-split-change",
 "checkout-extra-empty-crate","sale-with-change-and-extra-crate","extra-crate-operational-guard"];
const scopedPatch=candidates.map(name=>{
 const code=readFileSync(new URL("../validation/empties-settlement/candidate-"+name+".sql",import.meta.url),"utf8");
 assert.match(code,/^begin;$/m);assert.match(code,/\nrollback;\s*$/);
 return code.replace(/^begin;$/m,"").replace(/\nrollback;\s*$/,"");
});
sql(`begin;
${scopedPatch.join("\n")}
insert into private.businesses(id,status) values('${depot}','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values('${depot}','${owner}','active','owner');
insert into public.business_profiles(business_id,name,address,phone)
 values('${depot}','Synthetic crate checkout','Fixture road','08000000001');
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.customers disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
alter table public.money_owed disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count) values
 ('${crateA}','${depot}','Fixture 24-pocket','NBL',24),('${crateB}','${depot}','Fixture 12-pocket','IB',12);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active) values
 ('${drinkA}','${depot}','Fixture Lager A','50cl',24,18000,9000,4500,800,true,'NBL','Fixture 24-pocket','Fixture bottle A','${crateA}',true),
 ('${drinkB}','${depot}','Fixture Lager B','50cl',12,6000,3000,1500,600,true,'IB','Fixture 12-pocket','Fixture bottle B','${crateB}',true);
insert into public.customers(id,business_id,name,phone,empties_deposit_required)
 values('${customer}','${depot}','Fixture buyer','08000000051',false);
insert into public.stock(product_id,business_id,total_bottles) values('${drinkA}','${depot}',40),('${drinkB}','${depot}',24);
insert into public.empty_crate_stock(crate_type_id,business_id,quantity) values('${crateB}','${depot}',3);
insert into public.money_owed(customer_id,business_id,amount) values('${customer}','${depot}',7200);
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.customers enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
alter table public.money_owed enable trigger legacy_scope_business_write;
update private.business_selection_gate set enabled=true where singleton;
update private.full_checkout_pilot set business_id='${depot}',enabled=true where singleton;
insert into private.empties_settlement_checkout_pilot values('${depot}',true);
update private.business_crate_count_gate set enabled=false where singleton;
update private.business_receiving_gate set enabled=false where singleton;
grant execute on function public.owner_empties_settlement_available(uuid) to authenticated;
grant execute on function public.check_business_sale_change_and_extra_crate(uuid,uuid) to authenticated;
grant execute on function public.save_business_sale_with_change_and_extra_crate(uuid,uuid,uuid,date,integer,jsonb,jsonb,integer,integer,integer,uuid,integer,text,integer) to authenticated;
notify pgrst, 'reload schema';
commit;`);
const client=createClient(api,env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
assert.ifError((await client.auth.signInWithPassword({email,password})).error);
const membership=await client.rpc("list_my_businesses_for_setup");
assert.ifError(membership.error);assert.deepEqual(membership.data.map(row=>row.business_id),[depot]);
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--webpack","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env});
let browser;
try{
  let ready=false;
  for(let i=0;i<90;i++){
    try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Disposable app did not start");
  browser=await chromium.launch();
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:"Africa/Lagos"});
  const page=await ctx.newPage();
  const route="/businesses/"+depot+"/sales";
  await page.goto(app+"/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await page.waitForURL(u=>!u.pathname.startsWith("/sign-in"));
  const checkoutScripts=url=>url.origin===app && url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js");
  let releaseScripts;
  const scriptGate=new Promise(resolve=>{ releaseScripts=resolve; });
  let heldScripts=0;
  const holdScripts=async route=>{
    heldScripts++;
    await scriptGate;
    await route.continue();
  };
  await page.route(checkoutScripts,holdScripts);
  const screen=page.getByRole("region",{name:"Original checkout rehearsal"});
  const button=name=>screen.getByRole("button",{name,exact:true});
  const customerButton=screen.getByRole("button",{name:/Fixture buyer/});
  try {
    const response=await page.goto(app+route+"?rehearseOriginal=1",{waitUntil:"commit"});
    assert.equal(response.status(),200);
    await screen.getByText("Synthetic sales only.",{exact:false}).waitFor();
    await customerButton.waitFor();
    assert.ok(heldScripts>0,"Checkout scripts must be held for the cold-load proof");
    assert.equal(await customerButton.isEnabled(),false,"An unhydrated customer choice must not appear enabled");
  } finally {
    releaseScripts();
  }
  await page.waitForLoadState("load");
  await page.unroute(checkoutScripts,holdScripts);
  await screen.locator('[data-sale-draft][aria-busy="false"]').waitFor();
  assert.equal(await customerButton.isEnabled(),true);
  await customerButton.click();
  await screen.getByRole("group",{name:"Pricing for the next drink"}).waitFor();
  console.log("PASS: cold checkout enables the first customer tap only when ready");
  await screen.getByRole("button",{name:/^Wholesale\b/}).click();
  for(const [name,bottles] of [["Fixture Lager A",12],["Fixture Lager B",6]]){
    await screen.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name}).click();
    await screen.getByRole("group",{name:"Part of a crate"}).getByRole("button",{name:new RegExp("1/2 crate, "+bottles+" bottles")}).click();
    await button("Add to sale").click();
  }
  await button("Next: Empty returns").click();
  await button("Nothing returned").click();
  await button("Let customer owe the empties").click();
  await button("Multiple methods").click();
  const methods=screen.getByRole("group",{name:"Select methods received"});
  for(const name of ["Cash","Transfer"]){
    const method=methods.getByRole("button",{name,exact:true});
    assert.equal(await method.getAttribute("aria-pressed"),"false");
    await method.click();
    await methods.getByRole("button",{name,exact:true,pressed:true}).waitFor();
  }
  const cashField=screen.getByLabel("Cash received (₦)");
  const transferField=screen.getByLabel("Transfer received (₦)");
  await cashField.waitFor();
  await transferField.waitFor();
  assert.equal(await methods.getByRole("button",{pressed:true}).count(),2);
  await cashField.fill("8000");
  const remaining=screen.getByText("Left to pay for today’s drinks",{exact:true}).locator("..");
  await remaining.getByText("₦4,000",{exact:true}).waitFor();
  await methods.getByRole("button",{name:"Transfer",exact:true,pressed:true}).waitFor();
  await transferField.fill("4300");
  await screen.getByLabel("Empty crate the customer took").selectOption(crateB);
  await screen.getByRole("checkbox",{name:/We still owe the customer.*300.*change/}).click();
  await remaining.getByText("₦0",{exact:true}).waitFor();
  await screen.getByRole("button",{name:/^Review · Collect/}).click();
  await screen.getByText("No deposit or old-debt payment.",{exact:true}).waitFor();
  assert.equal(sql(`select count(*) from public.sales where business_id='${depot}'`),"0");
  await button("Continue to save").click();
  let dropped=false;
  const match=url=>url.pathname===route;
  const intercept=async exchange=>{
    if(dropped||exchange.request().method()!=="POST"||!exchange.request().headers()["next-action"])
      return exchange.continue();
    const rsp=await exchange.fetch();
    assert.equal(rsp.status(),200);
    dropped=true;
    return exchange.abort("failed");
  };
  await page.route(match,intercept);
  await button("Confirm & save sale").click();
  await screen.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
  await page.unroute(match,intercept);
  assert.equal(dropped,true);
  await page.reload();
  await screen.getByRole("button",{name:"Check Sale",exact:true}).click();
  await page.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
  await page.getByText("1 × 12-pocket",{exact:true}).waitFor();
  await page.getByText("Change we still owe",{exact:true}).locator("..").getByText("₦300",{exact:true}).waitFor();
  const confirmed=JSON.parse(sql(`select json_build_object(
    'sales',(select count(*) from public.sales where business_id='${depot}'),
    'old_debt',(select amount from public.money_owed where customer_id='${customer}'),
    'change_owed',(select amount from private.unpaid_sale_change_receipts where business_id='${depot}'),
    'crate_stock',(select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${crateB}'),
    'crates_owed',(select quantity from public.crate_obligations where business_id='${depot}' and customer_id='${customer}' and crate_type_id='${crateB}'),
    'bottles_owed',(select sum(quantity) from public.bottle_obligations where business_id='${depot}' and customer_id='${customer}'),
    'debt_payments',(select count(*) from public.customer_payments where business_id='${depot}'))`));
  assert.deepEqual(confirmed,{sales:1,old_debt:7200,change_owed:300,crate_stock:2,crates_owed:1,bottles_owed:18,debt_payments:0});
  const receiptLink=page.getByRole("link",{name:"View original receipt",exact:true});
  await receiptLink.click();
  await page.waitForURL(url=>url.pathname.startsWith(route+"/") && url.pathname.endsWith("/receipt"));
  const receiptFacts=page.getByRole("region",{name:"Crate and change at checkout",exact:true});
  await receiptFacts.getByText("Change still owed at checkout",{exact:true}).waitFor();
  await receiptFacts.getByText("₦300",{exact:true}).waitFor();
  await receiptFacts.getByText("1 × 12-pocket",{exact:true}).waitFor();
  assert.equal(sql(`select count(*) from public.sales where business_id='${depot}'`),"1");
  const anonymous=await browser.newPage();
  await anonymous.goto(page.url());
  await anonymous.waitForURL(url=>url.pathname.startsWith("/sign-in"));
  assert.equal(await anonymous.getByRole("region",{name:"Crate and change at checkout",exact:true}).count(),0);
  await anonymous.close();
  console.log("PASS: genuine disposable sign-in, one-sale recovery and owner-only reopened receipt");
}finally{
  await browser?.close();
  child.kill("SIGTERM");
}
