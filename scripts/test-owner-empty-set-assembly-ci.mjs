import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const api="http://127.0.0.1:54321", db="postgresql://postgres:postgres@127.0.0.1:54322/postgres", app="http://127.0.0.1:3000";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.DEPOTFLOW_EMPTY_SET_ASSEMBLY_E2E,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
assert.equal(process.env.DB_URL,db);
assert.equal(process.env.API_URL,api);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
assert.equal(process.env.NEXT_PUBLIC_SITE_URL,app);
const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
assert.match(key,/^sb_publishable_/);
const psql=(...args)=>execFileSync("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1",...args],{encoding:"utf8"}).trim();
const sql=statement=>psql("-c",statement);
const docs="docs/release-evidence/";
const depot="a7300000-0000-4000-9000-000000000001", otherDepot="a7300000-0000-4000-9000-000000000002";
const oldOwner="a7300000-0000-4000-8000-000000000002", oldOther="a7300000-0000-4000-8000-000000000003";
const product="e9900000-0000-4000-9000-000000000002", crate="e9900000-0000-4000-9000-000000000001";
for(const name of ["customer-empty-intake","fix-empty-intake-grouping","brewery-surplus-empty-stock",
  "owner-agreed-empty-settlement","brewery-returns-purchases","opening-brewery-stock-carry-forward"]) psql("-f",docs+"candidate-"+name+".sql");
function pinned(name,hash){
  const data=readFileSync(".ci-pinned-checkout-reserve/"+docs+name);
  assert.equal(createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex"),hash);
  return data.toString();
}
function between(text,start,end){
  const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a && text.split(start).length===2 && text.split(end).length===2);
  return text.slice(a,b);
}
// Use only the exact checkout reserve storage and stock revision, not any
// checkout action or receipt wrapper, in this independent rehearsal.
const ledger=pinned("candidate-packing-crate-ledger.sql","3f6803c6e5a52356f56ee0b83ff84444cf928aaf");
sql(between(ledger,"create table private.packing_bare_crate_stock","create table private.packing_crate_loans")+
    between(ledger,"create table private.packing_crate_reclassifications","-- Original issue facts only")+
    "alter table private.packing_bare_crate_stock enable row level security; "+
    "revoke all on private.packing_bare_crate_stock from public, anon, authenticated, service_role;");
sql(pinned("candidate-packing-source-revision.sql","311897f5b0e38286cf70353fd7cab41ab474b99a"));
const fixtureFile=docs+"verify-owner-empty-set-assembly.sql";
for(const path of [docs+"candidate-assemble-empty-sets.sql",docs+"candidate-owner-empty-set-assembly.sql",fixtureFile]) psql("-f",path);

const admin=createClient(api,process.env.SECRET_KEY??process.env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const password=randomUUID()+"!aB1", accounts=[];
const signup=sql("select enabled from private.business_auth_signup_gate where singleton");
assert.match(signup,/^[tf]$/);
sql("update private.business_auth_signup_gate set enabled=true where singleton");
try {
  for(const [prior,id,email] of [[oldOwner,depot,"packing-owner-a@example.test"],[oldOther,otherDepot,"packing-owner-b@example.test"]]){
    const result=await admin.auth.admin.createUser({email,password,email_confirm:true});
    assert.ifError(result.error);
    const actor=result.data.user.id;
    assert.match(actor,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.equal(sql(`with moved as (update private.business_memberships set user_id='${actor}' where business_id='${id}' and user_id='${prior}' and status='active' returning 1) select count(*) from moved`),"1");
    accounts.push({id,email,actor});
  }
} finally {sql("update private.business_auth_signup_gate set enabled="+(signup==="t"?"true":"false")+" where singleton");}
const [owner,other]=accounts;
const segments=readFileSync(fixtureFile,"utf8").split("do $acl$");
assert.equal(segments.length,2);
const sample=segments[0].replace("bottle_type,crate_type_id)","bottle_type,crate_type_id,empty_family)")
  .replace(`'Assembly test Goldberg','${crate}');`,`'Assembly test Goldberg','${crate}','NB');`)
  .replace(oldOwner,owner.actor);
assert.ok(sample.includes("crate_type_id,empty_family)") && sample.includes(`'${crate}','NB');`));
sql(sample+`
  insert into private.empty_set_assembly_gates values ('${depot}',true);
  select private.reclassify_reviewed_packing_bare_crates('${depot}',gen_random_uuid(),'${crate}',6,1,packing_count_revision)
  from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${crate}';
  update private.business_selection_gate set enabled=true where singleton;
  notify pgrst, 'reload schema';
  commit;
`);
for(const account of accounts){
  account.client=createClient(api,key,{auth:{persistSession:false,autoRefreshToken:false}});
  assert.ifError((await account.client.auth.signInWithPassword({email:account.email,password})).error);
  const membership=await account.client.rpc("list_my_businesses_for_setup");
  assert.ifError(membership.error);
  assert.deepEqual(membership.data.map(row=>row.business_id),[account.id]);
}
let review;
for(let i=0;i<20;i++){
  review=await owner.client.rpc("review_owner_empty_set_assembly",{p_business:depot,p_product:product});
  if(!review.error)break;
  await delay(300);
}
assert.ifError(review?.error);
assert.equal(typeof review.data.crateRevision,"string");
assert.match(review.data.crateRevision,/^\d+$/);
assert.equal(review.data.typedCrates,5);
assert.equal(review.data.looseBottles,52);
const denied=await other.client.rpc("review_owner_empty_set_assembly",{p_business:depot,p_product:product});
assert.equal(denied.error?.code,"42501");
const anonymous=createClient(api,key,{auth:{persistSession:false,autoRefreshToken:false}});
assert.ok((await anonymous.rpc("review_owner_empty_set_assembly",{p_business:depot,p_product:product})).error);

const state=()=>JSON.parse(sql(`select json_build_object(
 'crates',(select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${crate}'),
 'reserve',(select quantity from private.packing_bare_crate_stock where business_id='${depot}' and crate_type_id='${crate}'),
 'bottles',(select quantity from public.empty_bottle_stock where business_id='${depot}' and bottle_type='Assembly test Goldberg'),
 'receipts',(select count(*) from private.empty_set_assembly_receipts where business_id='${depot}')
)`));
const before={crates:5,reserve:1,bottles:52,receipts:0},after={crates:1,reserve:1,bottles:4,receipts:1};
assert.deepEqual(state(),before);
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env:process.env});
const emptyURL=app+`/businesses/${depot}/stock/empties`, packURL=emptyURL+`/pack/${product}`;
let browser;
try{
  let ready=false;
  for(let i=0;i<90;i++){
    try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break;}}catch{}
    await delay(1000);
  }
  assert.ok(ready,"Next.js fixture did not start");
  browser=await chromium.launch();
  async function login(email){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:"Africa/Lagos"});
    const page=await context.newPage();
    await page.goto(app+"/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL(url=>!url.pathname.startsWith("/sign-in"),{timeout:15000});
    return page;
  }
  const outsider=await login(other.email);
  assert.equal((await outsider.goto(packURL)).status(),404);
  await outsider.context().close();
  const page=await login(owner.email);
  assert.equal((await page.goto(emptyURL)).status(),200);
  await page.locator("summary").filter({hasText:"NB"}).first().click();
  await page.getByRole("link",{name:"Pack empty sets with Assembly test Goldberg bottles"}).click();
  await page.waitForURL(packURL);
  async function enterCounts(){
    await page.getByLabel("How many crates are bare and free to use?").fill("4");
    await page.getByRole("button",{name:"Review packing"}).click();
    const packed=page.getByLabel("How many complete sets did you pack?");
    assert.equal(await packed.inputValue(),"");
    await packed.fill("4");
  }
  await enterCounts();
  sql(`begin; alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
    update public.empty_crate_stock set quantity=quantity where business_id='${depot}' and crate_type_id='${crate}';
    alter table public.empty_crate_stock enable trigger legacy_scope_business_write; commit;`);
  await page.getByRole("button",{name:"Save packed sets"}).click();
  await page.getByText("Stock changed. Nothing from this save was added.",{exact:false}).waitFor();
  assert.deepEqual(state(),before);
  await page.getByRole("button",{name:"Reload stock"}).click();
  await enterCounts();
  await page.route(packURL,async route=>{
    if(route.request().method()!=="POST")return route.continue();
    assert.ok((await route.fetch()).ok());
    await route.abort("connectionreset");
  },{times:1});
  await page.getByRole("button",{name:"Save packed sets"}).click();
  await page.getByText("The save isn’t confirmed.",{exact:false}).waitFor();
  assert.deepEqual(state(),after);
  await page.goto(emptyURL);
  await page.getByRole("link",{name:"Check packing save"}).click();
  await page.waitForURL(packURL);
  await page.getByRole("button",{name:"Check save"}).click();
  await page.getByText("4 complete sets added",{exact:true}).waitFor();
  await page.reload();
  await page.getByRole("button",{name:"Retry same save"}).click();
  await page.getByText("4 complete sets added",{exact:true}).waitFor();
  await page.getByRole("link",{name:"Done"}).click();
  await page.waitForURL(emptyURL);
  assert.equal(await page.getByRole("link",{name:"Check packing save"}).count(),0);
  assert.deepEqual(state(),after);
  console.log("PASS: two real Auth owners, PostgREST revision, stale review, lost-reply recovery and checkout reserve.");
} finally {await browser?.close(); child.kill();}
