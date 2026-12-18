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
assert.equal(env.DEPOTFLOW_ISSUED_CRATE_E2E_WRITE,undefined);
assert.equal(env.DEPOTFLOW_MIXED_ROUTE_E2E,"I_VERIFY_DISPOSABLE_MIXED_ROUTE_ONLY");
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
const email="mixed-route-"+randomUUID()+"@example.test",password=randomUUID()+"!Ab9";
const otherEmail="mixed-route-other-"+randomUUID()+"@example.test",otherPassword=randomUUID()+"!Ab9";
const otherDepot="a7410000-0000-4000-9000-000000000002";
const signup=sql("select enabled from private.business_auth_signup_gate where singleton");
assert.match(signup,/^[tf]$/);
let owner,otherOwner;
try{
  sql("update private.business_auth_signup_gate set enabled=true where singleton");
  const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
  assert.ifError(error);
  owner=data.user.id;
  assert.match(owner,/^[0-9a-f-]{36}$/);
  const outsider=await admin.auth.admin.createUser({email:otherEmail,password:otherPassword,email_confirm:true});
  assert.ifError(outsider.error);
  otherOwner=outsider.data.user.id;
  assert.match(otherOwner,/^[0-9a-f-]{36}$/);
}finally{
  sql("update private.business_auth_signup_gate set enabled="+(signup==="t"?"true":"false")+" where singleton");
}
const paths=[
 ...["candidate-exact-checkout-kobo-quote","candidate-exact-sale-line-precision","candidate-exact-receipt-rounding","candidate-tenant-exact-sale-writer","candidate-exact-checkout-pilot-capability","candidate-exact-per-line-cutover"]
   .map(name=>"../../docs/release-evidence/"+name+".sql"),
 "./candidate-owner-mixed-mode-capability.sql","./candidate-mixed-mode-stock-preflight.sql","./candidate-bind-mixed-mode.sql",
];
const scopedPatch=paths.map(path=>{
 const code=readFileSync(new URL(path,import.meta.url),"utf8");
 if(path.includes("capability.sql")&&path.startsWith("./")||path.includes("candidate-bind-mixed-mode.sql")){
   assert.match(code,/^begin;$/m);assert.match(code,/\nrollback;\s*$/);
 }
 return code.replace(/^begin;$/m,"").replace(/\n(?:commit|rollback);\s*$/i,"");
});
sql(`begin;
${scopedPatch.join("\n")}
insert into private.businesses(id,status) values('${depot}','active'),('${otherDepot}','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('${depot}','${owner}','active','owner'),('${otherDepot}','${otherOwner}','active','owner');
insert into public.business_profiles(business_id,name,address,phone)
 values('${depot}','Synthetic mixed checkout','Fixture road','08000000001');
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
update private.business_crate_count_gate set enabled=false where singleton;
update private.business_receiving_gate set enabled=false where singleton;
-- Exact v4 only in this verified disposable fixture.
update private.exact_checkout_gate set enabled=true,business_id='${depot}',
 price_version='exact-naira10-per-line-v4' where singleton;
insert into private.mixed_sale_checkout_release_gate(business_id,enabled) values('${depot}',false);
notify pgrst, 'reload schema';
commit;`);
const client=createClient(api,env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
assert.ifError((await client.auth.signInWithPassword({email,password})).error);
const membership=await client.rpc("list_my_businesses_for_setup");
assert.ifError(membership.error);assert.deepEqual(membership.data.map(row=>row.business_id),[depot]);
const args={p_business_id:depot};
const gate=async expected=>{
  const result=await client.rpc("owner_mixed_sale_checkout_ready",args);
  assert.ifError(result.error); assert.equal(result.data,expected);
};
await gate(false);
const count=()=>sql(`select count(*) from public.sales where business_id='${depot}'`);
const stock=()=>sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drinkB}'`);
assert.equal(count(),"0");assert.equal(stock(),"24");
assert.equal(env.SUPABASE_URL===api||!env.SUPABASE_URL,true);
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--webpack","--hostname","127.0.0.1","--port","3000"],{
  env,stdio:"inherit",
});
let browser;
try{
  let ready=false;
  for(let i=0;i<90&&child.exitCode===null;i++){
    try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Disposable app did not start");
  browser=await chromium.launch();
  const phone=()=>browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:"Africa/Lagos"});
  const normal="/businesses/"+depot+"/sales", mixed=normal+"?mixed=1";
  async function signIn(email,password) {
    const page=await phone();
    await page.goto(app+"/sign-in");
    await page.getByLabel("Email").fill(email);await page.getByLabel("Password").fill(password);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL(url=>url.pathname!=="/sign-in");
    return page;
  }
  const page=await signIn(email,password);
  await page.goto(app+mixed);
  await page.getByRole("heading",{name:"Mixed checkout paused"}).waitFor();
  assert.equal(await page.getByRole("region",{name:"Original depot checkout"}).count(),0);
  sql(`update private.mixed_sale_checkout_release_gate set enabled=true where business_id='${depot}'`);
  await gate(true);
  const outsider=await signIn(otherEmail,otherPassword);
  assert.equal((await outsider.goto(app+mixed)).status(),404);
  await outsider.close();
  const anonymous=await phone();
  await anonymous.goto(app+mixed);
  assert.equal(new URL(anonymous.url()).pathname,"/sign-in");
  await anonymous.close();
  assert.equal((await page.goto(app+mixed)).status(),200);
  const screen=page.getByRole("region",{name:"Original depot checkout"});
  const button=name=>screen.getByRole("button",{name,exact:true});
  const product=()=>screen.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:"Fixture Lager B"});
  await screen.locator('[data-sale-draft][aria-busy="false"]').waitFor();
  await screen.getByRole("button",{name:/Fixture buyer/}).click();
  await screen.getByRole("button",{name:/^Retail\b/}).click();
  await product().click();
  await screen.getByRole("button",{name:"Add one bottle",exact:true}).click();
  await button("Add to sale").click();
  await screen.getByRole("button",{name:/^Wholesale\b/}).click();
  await product().click();
  await screen.getByRole("group",{name:"Part of a crate"}).getByRole("button",{name:/1\/2 crate, 6 bottles/}).click();
  await button("Add to sale").click();
  const cartDetails=screen.locator("details").filter({has:page.getByText("This sale",{exact:true})});
  await cartDetails.waitFor();
  if(await cartDetails.getAttribute("open")===null) await cartDetails.locator("summary").click();
  const cart=cartDetails.getByRole("button",{name:/Change quantity for Fixture Lager B/});
  await cart.first().waitFor();
  console.log("PASS: signed cart is visible with both price lines");
  assert.equal(await cart.count(),2);
  await cart.filter({hasText:"Retail ·"}).click();
  await button("Save quantity").waitFor();
  await button("Back to drinks").click();
  await button("Next: Empty returns").click();
  const returns=screen.getByRole("region",{name:"Mixed sale empties"});
  await returns.getByText("7 Fixture bottle B bottles",{exact:true}).waitFor();
  assert.equal(await button("Next: Enter payment").isEnabled(),false);
  await button("All returned").click();
  await button("Next: Enter payment").click();
  console.log("PASS: signed mixed empties requires explicit confirmation");
  const methods=screen.getByRole("group",{name:"How the customer paid"});
  assert.deepEqual(await methods.getByRole("button").allTextContents(),["Cash"]);
  await methods.getByRole("button",{name:"Cash",exact:true}).click();
  await methods.getByRole("button",{name:"Cash",exact:true,pressed:true}).waitFor();
  await button("Full").click();
  const paid=screen.getByLabel("Received for today's sale (₦)");
  await paid.evaluate(node=>new Promise((resolve,reject)=>{
    const started=Date.now();
    const check=()=>{
      if(node.value==="3600") resolve();
      else if(Date.now()-started>5000) reject(Error("Displayed full payment was "+node.value));
      else setTimeout(check,50);
    };
    check();
  }));
  const review=screen.getByRole("button",{name:/^Review(?: · Collect [^\n]+| sale)$/});
  try { await review.click({timeout:12000}); } catch(error) {
    const alerts=await screen.getByRole("alert").allTextContents();
    const choices=await screen.getByRole("button").allTextContents();
    throw Error(JSON.stringify({phase:"payment before review",alerts,choices}),{cause:error});
  }
  await button("Continue to save").click();
  assert.equal(count(),"0");
  console.log("PASS: signed review did not create a sale");
  let dropped=false;
  const match=url=>url.pathname===normal;
  const intercept=async exchange=>{
    if(dropped||exchange.request().method()!=="POST"||!exchange.request().headers()["next-action"])
      return exchange.continue();
    const rsp=await exchange.fetch();
    assert.equal(rsp.status(),200);
    dropped=true;return exchange.abort("failed");
  };
  await page.route(match,intercept);
  await button("Confirm & save sale").click();
  await screen.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
  await page.unroute(match,intercept);
  assert.equal(dropped,true);assert.equal(count(),"1");assert.equal(stock(),"17");
  sql(`update private.mixed_sale_checkout_release_gate set enabled=false where business_id='${depot}'`);
  await gate(false);
  await page.reload();
  await page.getByRole("heading",{name:"Mixed checkout paused"}).waitFor();
  await page.getByRole("button",{name:"Check Sale",exact:true}).click();
  await page.getByText("Sale already recorded. No second sale was recorded.",{exact:true}).waitFor();
  await page.getByRole("link",{name:"View original receipt",exact:true}).click();
  await page.waitForURL(url=>url.pathname.startsWith(normal+"/")&&url.pathname.endsWith("/receipt"));
  const saved=sql(`select id from public.sales where business_id='${depot}'`);
  assert.match(saved,/^[0-9a-f-]{36}$/);
  assert.equal(sql(`select string_agg(total_bottles::text||':'||line_total::numeric(10,2)::text,',' order by total_bottles) from public.sale_items where sale_id='${saved}'`),"1:600.00,6:3000.00");
  assert.equal(stock(),"17");assert.equal(count(),"1");
  assert.equal(sql(`select amount from public.money_owed where customer_id='${customer}'`),"7200");
  console.log("PASS: signed normal mixed route, closed gate, two owners, two prices, stock, lost response, pause, one receipt.");
}finally{
  try{await browser?.close()}finally{if(child.exitCode===null) child.kill("SIGTERM")}
}
