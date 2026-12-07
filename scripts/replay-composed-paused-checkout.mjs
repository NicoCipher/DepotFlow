// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
const db=new PGlite({extensions:{pgcrypto,uuid_ossp}});
const go=async(file)=>{
  try {await db.exec(fs.readFileSync(file,"utf8"))}
  catch(e){console.error(file,e.message,e.code,e.detail,e.where,e.hint);throw new Error("Replay failed");}
};
try {
await go("supabase/tests/bootstrap.sql");
await go("supabase/tests/fixtures/bootstrap_storage_for_history.sql");
for(const file of fs.readdirSync("supabase/migrations").filter(f=>f.endsWith(".sql")).sort()){
 if(file.startsWith("20261030100000")) await go("supabase/tests/fixtures/tenant_client_maintenance_acl_before.sql");
 if(file.startsWith("20261018112000")) await db.exec("alter table auth.users owner to supabase_auth_admin; grant usage on schema auth to supabase_auth_admin");
 if(file.startsWith("20261018124000")) await db.exec("update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton; begin; set local depotflow.legacy_creation_cutover_attempt='confirmed'");
 await go("supabase/migrations/"+file);
}
for(const file of ["candidate-confirm-saved-opening-crates.sql","candidate-invited-depot-setup.sql","candidate-owner-starting-stock.sql"]) await go("docs/release-evidence/"+file);
await go("docs/release-evidence/candidate-post-on-hand-opening-stock.sql");
await go("docs/release-evidence/candidate-owner-empty-return-handoff.sql");
const bundle=fs.readFileSync("docs/release-evidence/paused-full-checkout-release.sql","utf8");

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"depotflow-paused-"));
try {
 const presence=async()=>(await db.query(`select
   to_regclass('private.full_checkout_pilot') is not null pilot,
   to_regclass('private.checkout_complete_return_proofs') is not null proof,
   to_regprocedure('public.owner_checkout_complete_return_options(uuid,uuid[])') is not null options`)).rows[0];
 const absent={pilot:false,proof:false,options:false};
 assert.deepEqual(await presence(),absent);
 const reviewedPins={"guard":"e288d7157c14c4dea424dbb5da9300a2","writer":"96b22fa1ba7e2418aeec7edcac118c0a","recovery":"734d81c4a37edc0bc385ca357b8860eb"};
 assert.match(bundle,/\ncommit;\s*$/i);
 // Read the exact old release definitions and roll the rehearsal back.
 await db.exec(bundle.replace(/\ncommit;\s*$/i,""));
 const installedPins=(await db.query(`select
   md5(pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure)) writer,
   md5(pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure)) guard,
   md5(pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure)) recovery`)).rows[0];
 await db.exec("rollback;");
 assert.deepEqual(installedPins,reviewedPins,"The prior paused package must match the separately verified checkout definitions");
 assert.deepEqual(await presence(),absent);
 const pinFile=path.join(tmp,"reviewed-pins.json"), candidatePath=path.join(tmp,"candidate.sql");
 fs.writeFileSync(pinFile,JSON.stringify(reviewedPins));
 console.log(execFileSync(process.execPath,["scripts/assemble-paused-complete-checkout.mjs",pinFile,candidatePath],{encoding:"utf8"}).trim());
 const candidate=fs.readFileSync(candidatePath,"utf8");
 const noChange=async(sql,expected)=>{
   await assert.rejects(db.exec(sql),expected);
   await db.exec("rollback;");
   assert.deepEqual(await presence(),absent);
 };
 await db.exec("update private.business_sales_gate set enabled=true where singleton");
 await noChange(candidate,/gates must remain OFF/);
 await db.exec("update private.business_sales_gate set enabled=false where singleton");
 const changed=candidate.replace(reviewedPins.writer,"00000000000000000000000000000000");
 assert.notEqual(changed,candidate);
 await noChange(changed,/reviewed writer definition changed/);
 await noChange(candidate.replace(/commit;\s*$/i,"do $forced$begin raise exception 'forced late failure';end $forced$; commit;"),/forced late failure/);
 await db.exec(candidate);
 assert.deepEqual(await presence(),{pilot:true,proof:true,options:true});
 await go("docs/release-evidence/verify-paused-complete-checkout-install.sql");
 if(process.env.GITHUB_ACTIONS==="true" && process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP)){
   const evidence=path.join(process.env.RUNNER_TEMP,"depotflow-paused-checkout-evidence");
   fs.mkdirSync(evidence);
   fs.copyFileSync(candidatePath,path.join(evidence,"paused-checkout-candidate.sql"),fs.constants.COPYFILE_EXCL);
   fs.copyFileSync(pinFile,path.join(evidence,"reviewed-database-fingerprints.json"),fs.constants.COPYFILE_EXCL);
   fs.writeFileSync(path.join(evidence,"README.txt"),
     "Disposable-check evidence only. This package leaves sales off. Do not apply to a hosted project without an independent approved rehearsal.\n",
     {flag:"wx"});
 }
 console.log("PASS: exact composed release installs paused, refuses incorrect fingerprints and broad activation, and rollback leaves no checkout objects.");
} finally {
 fs.rmSync(tmp,{recursive:true,force:true});
}
} finally { await db.close(); }
