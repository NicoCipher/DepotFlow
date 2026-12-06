import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
const api="http://127.0.0.1:54321",app="http://127.0.0.1:3000",db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.DB_URL,db);
assert.equal(process.env.API_URL,api);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
assert.match(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,/^sb_publishable_/);
const depot="a7300000-0000-4000-9000-000000000001", second="a7300000-0000-4000-9000-000000000002";
const owner="a7300000-0000-4000-8000-000000000002", other="a7300000-0000-4000-8000-000000000003";
const sql=(cmd)=>execFileSync("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1","-c",cmd],{encoding:"utf8"}).trim();
const admin=createClient(api,process.env.SECRET_KEY??process.env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const password=randomUUID()+"!aB1";
for(const [id,email] of [[owner,"rehearsal-owner-a@example.test"],[other,"rehearsal-owner-b@example.test"]]){
 const {error}=await admin.auth.admin.updateUserById(id,{email,password,email_confirm:true});
 if(error) throw new Error("Synthetic auth setup failed: "+error.code);
}
const before=Number(sql("select count(*) from public.sales where business_id='"+depot+"'"));
const route="/businesses/"+depot+"/sales";
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3000"],{stdio:"inherit",env:process.env});
let b;
try{
 let ready=false;
 for(let i=0;i<90;i++){try{if((await fetch(app+"/sign-in",{signal:AbortSignal.timeout(2500)})).ok){ready=true;break;}}catch{} await delay(1000);}
 assert.ok(ready,"App did not start");
 b=await chromium.launch();
 async function signIn(email){
  const ctx=await b.newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  const p=await ctx.newPage();
  await p.goto(app+"/sign-in");
  await p.getByLabel("Email").fill(email);
  await p.getByLabel("Password").fill(password);
  await p.getByRole("button",{name:"Sign in",exact:true}).click();
  await p.waitForURL(u=>!u.pathname.startsWith("/sign-in"),{timeout:30000});
  return p;
 }
 const p=await signIn("rehearsal-owner-a@example.test");
 // Existing replay proved an audited handoff stays paused. Enable only on synthetic fixture.
 sql("update private.full_checkout_pilot set enabled=true where singleton and business_id='"+depot+"'");
 const check=await p.goto(app+route);
 assert.equal(check.status(),200);
 const bPage=await signIn("rehearsal-owner-b@example.test");
 assert.equal((await bPage.goto(app+route)).status(),404);
 assert.equal(sql("select count(*) from private.full_checkout_pilot where enabled and business_id='"+second+"'"),"0");
 await p.getByLabel("Customer",{exact:true}).selectOption("a7300000-0000-4000-9000-000000000051");
 await p.getByLabel("Drink",{exact:true}).selectOption("a7300000-0000-4000-9000-000000000041");
 await p.getByRole("button",{name:"Add drink to sale"}).click();
 await p.getByRole("button",{name:"Review returned empties"}).click();
 await p.getByRole("button",{name:/Something is different/}).click();
 await p.getByRole("textbox",{name:"A return crate empty crates"}).fill("0");
 await p.getByRole("textbox",{name:"Empty bottles · A return bottle"}).fill("0");
 await p.getByRole("button",{name:"Next: Enter payment"}).click();
 await p.getByRole("button",{name:"Split payment",exact:true}).click();
 for(const [label,value] of [["Cash (₦)","3500"],["Bank transfer (₦)","2500"],["POS (₦)","1500"]])
  await p.getByLabel(label,{exact:true}).fill(value);
 await p.getByLabel("How was the deposit paid?").selectOption("transfer");
 await p.getByText("Pay a previous balance",{exact:true}).click();
 await p.getByRole("button",{name:"Check previous balance"}).click();
 await p.getByText("₦1,900",{exact:true}).waitFor();
 await p.getByLabel("Pay toward old balance (₦)").fill("1000");
 await p.getByLabel("Old balance payment method").selectOption("pos");
 await p.getByRole("checkbox",{name:/I collected/}).check();
 await p.getByRole("button",{name:"Record sale",exact:true}).click();
 await p.getByText("Sale recorded",{exact:true}).waitFor();
 assert.equal(Number(sql("select count(*) from public.sales where business_id='"+depot+"'")),before+1);
 const info=JSON.parse(sql("select row_to_json(r) from (select id,verification_token from public.sales where business_id='"+depot+"' order by created_at desc,id desc limit 1) r"));
 assert.match(info.id,/^[0-9a-f-]{36}$/);
 assert.equal(sql("select count(*) from private.sale_deposit_liabilities where sale_id='"+info.id+"'"),"1");
 assert.equal(sql("select total_bottles from public.stock where product_id='a7300000-0000-4000-9000-000000000041'"),"0");
 assert.equal(sql("select amount from public.money_owed where business_id='"+depot+"' and customer_id='a7300000-0000-4000-9000-000000000051'"),"1400");
 sql("update private.full_checkout_pilot set enabled=false where singleton");
 await p.goto(app+route+"/"+info.id+"/receipt");
 await p.getByRole("region",{name:"Payment breakdown"}).getByText("₦14,500",{exact:true}).waitFor();
 const signedOut=await b.newPage();
 await signedOut.goto(app+"/verify/"+info.verification_token);
 await signedOut.getByRole("region",{name:"Payment breakdown"}).getByText("₦14,500",{exact:true}).waitFor();
 console.log("PASS: Android-size checkout through GoTrue/PostgREST, real split+deposit+old balance, other owner denied, one committed sale and receipt readable after pause.");
}finally{
 if(b) await b.close();
 child.kill();
}
