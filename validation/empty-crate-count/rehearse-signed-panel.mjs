import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {createClient} from "@supabase/supabase-js";
import {chromium} from "playwright";

const env=process.env,api="http://127.0.0.1:54321",app="http://127.0.0.1:3000";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
assert.equal(env.GITHUB_ACTIONS,"true");
assert.equal(env.DEPOTFLOW_SIGNED_COUNT_E2E,"I_VERIFY_DISPOSABLE_COUNT_ONLY");
assert.equal(env.DB_URL,db);assert.equal(env.API_URL,api);assert.equal(env.NEXT_PUBLIC_SUPABASE_URL,api);
const sql=str=>execFileSync("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1","-c",str],{encoding:"utf8",timeout:30000}).trim();
assert.match(sql("show server_version"),/^17\./);
const depot="89c00000-0000-4000-9000-000000000021",other="89c00000-0000-4000-9000-000000000022";
const crate="89c00000-0000-4000-9000-000000000031",customer="89c00000-0000-4000-9000-000000000051";
const key=env.SECRET_KEY??env.SERVICE_ROLE_KEY;
assert.ok(key);assert.match(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,/^sb_publishable_/);
assert.equal(sql(`select count(*) from private.businesses where id='${depot}'`),"0");
const admin=createClient(api,key,{auth:{persistSession:false,autoRefreshToken:false}});
const passwords=[randomUUID()+"!Ap9",randomUUID()+"!Bp9"];
const emails=[randomUUID()+"@example.test",randomUUID()+"@example.test"];
const owners=[];
const signup=sql("select enabled from private.business_auth_signup_gate where singleton");
assert.match(signup,/^[tf]$/);sql("update private.business_auth_signup_gate set enabled=true where singleton");
try{
 for(let i=0;i<2;i++){
  const x=await admin.auth.admin.createUser({email:emails[i],password:passwords[i],email_confirm:true});
  assert.ifError(x.error);assert.match(x.data.user.id,/^[a-f0-9-]{36}$/);owners.push(x.data.user.id);
 }
}finally{sql("update private.business_auth_signup_gate set enabled="+(signup==="t"?"true":"false")+" where singleton");}
const candidates=[
  "../../docs/release-evidence/candidate-customer-empty-intake.sql",
  "../../docs/release-evidence/candidate-fix-empty-intake-grouping.sql",
  "../../docs/release-evidence/candidate-customer-return-v2.sql",
  "../../docs/release-evidence/candidate-close-business-empty-crate-count.sql",
  "candidate-owner-count-receipt.sql","candidate-count-screen-gate.sql",
].map(name=>{
  const s=readFileSync(new URL(name,import.meta.url),"utf8");
  assert.match(s,/^begin;$/m);assert.match(s,/^(rollback|commit);\s*$/m);
  return s.replace(/^begin;$/m,"").replace(/^(rollback|commit);$/m,"");
});
sql(`begin;
${candidates.join("\n")}
insert into private.businesses(id,status) values('${depot}','active'),('${other}','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('${depot}','${owners[0]}','active','owner'),('${other}','${owners[1]}','active','owner');
insert into public.business_profiles(business_id,name,address,phone)
 values('${depot}','Count fixture A','Test road','08000000001'),('${other}','Count fixture B','Test road','08000000002');
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,name,empty_family,pocket_count,business_id)
 values('${crate}','Fixture NBL crate','NBL',12,'${depot}');
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.customers disable trigger legacy_scope_business_write;
insert into public.customers(id,business_id,name,phone,empties_deposit_required)
 values('${customer}','${depot}','Count fixture return customer','08000000011',false);
alter table public.customers enable trigger legacy_scope_business_write;
insert into private.customer_return_v2_gate(business_id,enabled) values('${depot}',true);
update private.business_bottle_count_gate set enabled=true where singleton;
update private.business_selection_gate set enabled=true where singleton;
update private.legacy_write_scope_gate set enabled=true where singleton;
update private.business_crate_count_gate set enabled=true where singleton;
notify pgrst,'reload schema';
commit;`);
const count=()=>sql(`select count(*) from private.business_empty_crate_counts where business_id='${depot}'`);
const stock=()=>sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${crate}'`);
assert.equal(count(),"0");
const ownerAPI=createClient(api,env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
assert.ifError((await ownerAPI.auth.signInWithPassword({email:emails[0],password:passwords[0]})).error);
const attemptClosed=()=>ownerAPI.rpc("owner_count_empty_crates_from_screen",{
 p_business_id:depot,p_request_id:randomUUID(),p_crate_type_id:crate,
 p_quantity:3,p_expected_quantity:0,p_business_date:"2026-12-18",
});
assert.equal((await attemptClosed()).error?.code,"42501");
const direct=await ownerAPI.rpc("count_business_empty_crates",{
 p_business_id:depot,p_request_id:randomUUID(),p_crate_type_id:crate,
 p_quantity:3,p_expected_quantity:0,p_business_date:"2026-12-18",
});
assert.equal(direct.error?.code,"42501");
assert.equal(count(),"0");
sql(`insert into private.empty_crate_count_screen_gate(business_id,enabled) values('${depot}',true)`);

const child=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env});
let browser;
try{
  let ready=false;
  for(let i=0;i<90&&child.exitCode===null;i++){
    try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break;}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Disposable app did not start");
  browser=await chromium.launch();
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:"Africa/Lagos"});
  const route="/businesses/"+depot+"/count-recovery-rehearsal";
  async function sign(page,i){
    await page.goto(app+"/sign-in");
    await page.getByLabel("Email").fill(emails[i]);await page.getByLabel("Password").fill(passwords[i]);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL(u=>u.pathname!=="/sign-in");
  }
  const outside=await browser.newPage();
  await sign(outside,1);
  assert.equal((await outside.goto(app+route)).status(),404);
  await outside.close();
  const page=await ctx.newPage();
  await sign(page,0);assert.equal((await page.goto(app+route)).status(),200);
  let dropped=false;
  const match=url=>url.pathname===route;
  const intercept=async r=>{
    if(dropped||r.request().method()!=="POST"||!r.request().headers()["next-action"]) return r.continue();
    assert.equal((await r.fetch({maxRedirects:0,maxRetries:0})).status(),200);
    dropped=true;return r.abort("failed");
  };
  await page.route(match,intercept);
  await page.getByLabel("Crates counted",{"exact":true}).fill("3");
  await page.getByRole("button",{name:"Review count",exact:true}).click();
  await page.getByRole("button",{name:"Save count",exact:true}).click();
  await page.getByText("Check the original count before entering another count.",{exact:true}).waitFor();
  await page.unroute(match,intercept);
  assert.equal(dropped,true);assert.equal(count(),"1");assert.equal(stock(),"3");
  // Another tab/session made a newer count using the real signed writer.
  const otherTab=createClient(api,env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  assert.ifError((await otherTab.auth.signInWithPassword({email:emails[0],password:passwords[0]})).error);
  const businessDate=sql(`select business_date from private.business_empty_crate_counts where business_id='${depot}'`);
  assert.match(businessDate,/^\d{4}-\d{2}-\d{2}$/);
  assert.ifError((await otherTab.rpc("owner_count_empty_crates_from_screen",{p_business_id:depot,p_request_id:randomUUID(),
    p_crate_type_id:crate,p_quantity:8,p_expected_quantity:3,p_business_date:businessDate})).error);
  assert.equal(count(),"2");assert.equal(stock(),"8");
  sql(`update private.empty_crate_count_screen_gate set enabled=false where business_id='${depot}'`);
  assert.equal((await attemptClosed()).error?.code,"42501");
  assert.equal(count(),"2");
  await ctx.clearCookies();
  await page.goto(app+route);assert.equal(new URL(page.url()).pathname,"/sign-in");
  await sign(page,0);assert.equal((await page.goto(app+route)).status(),200);
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  const receipt=page.getByRole("region",{name:"Empty crate activity",exact:true});
  await receipt.getByRole("heading",{name:"Empty crate count saved",exact:true}).waitFor();
  await receipt.getByText(/count changed from 0 to 3/).waitFor();
  await receipt.getByText("This is the original receipt, not the current stock count.",{exact:true}).waitFor();
  assert.equal(count(),"2");assert.equal(stock(),"8");
  console.log("PASS: signed phone-width crate recovery after a lost reply and reauthentication; newest count untouched.");
  sql(`update private.empty_crate_count_screen_gate set enabled=true where business_id='${depot}'`);
  const countFromTab=(quantity,previous)=>otherTab.rpc("owner_count_empty_crates_from_screen",{
    p_business_id:depot,p_request_id:randomUUID(),p_crate_type_id:crate,
    p_quantity:quantity,p_expected_quantity:previous,p_business_date:businessDate,
  });
  assert.ifError((await countFromTab(20,8)).error);
  const returns=()=>Number(sql(`select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'`));
  const returnFromTab=()=>otherTab.rpc("record_customer_return_v2",{
    p_business_id:depot,p_customer_id:customer,p_request_id:randomUUID(),p_business_date:businessDate,
    p_complete:[],p_bare:[{crateId:crate,quantity:1}],p_loose:[],p_bottle_credits:[],p_crate_credit:null,
  });
  const beforeReturns=returns();
  await page.goto(app+route);
  await page.getByText("Recorded count: 20",{exact:true}).waitFor();
  await page.getByLabel("Crates counted",{exact:true}).fill("17");
  await page.getByRole("button",{name:"Review count",exact:true}).click();
  await page.getByText("Change 20 to 17 crates.",{exact:true}).waitFor();
  assert.ifError((await returnFromTab()).error);
  assert.equal(stock(),"21");assert.equal(returns(),beforeReturns+1);
  const beforeStale=count();
  await page.getByRole("button",{name:"Save count",exact:true}).click();
  await page.getByText("Stock changed. This count was not saved. Refresh and count again.",{exact:true}).waitFor();
  assert.equal(count(),beforeStale);assert.equal(stock(),"21");
  assert.equal(sql(`select count(*) from private.business_empty_crate_count_fences where business_id='${depot}'`),"1");
  assert.equal(await page.getByRole("button",{name:"Check count",exact:true}).count(),0);
  await page.getByRole("button",{name:"Refresh recorded stock",exact:true}).click();
  await page.getByText("Recorded count: 21",{exact:true}).waitFor();
  await page.getByLabel("Crates counted",{exact:true}).fill("18");
  await page.getByRole("button",{name:"Review count",exact:true}).click();
  assert.ifError((await returnFromTab()).error);
  assert.equal(stock(),"22");assert.equal(returns(),beforeReturns+2);
  const beforeLost=count();
  dropped=false;
  await page.route(match,intercept);
  await page.getByRole("button",{name:"Save count",exact:true}).click();
  await page.getByText("Check the original count before entering another count.",{exact:true}).waitFor();
  await page.unroute(match,intercept);
  assert.equal(dropped,true);assert.equal(count(),beforeLost);assert.equal(stock(),"22");
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  await page.getByRole("heading",{name:"Count not saved",exact:true}).waitFor();
  assert.equal(count(),beforeLost);assert.equal(stock(),"22");
  assert.equal(sql(`select count(*) from private.business_empty_crate_count_fences where business_id='${depot}'`),"2");
  console.log("PASS: actual customer return makes reviewed physical count stale; lost stale reply recovers exact closed fence.");

}finally{
  try{await browser?.close();}finally{if(child.exitCode===null) child.kill("SIGTERM");}
}
