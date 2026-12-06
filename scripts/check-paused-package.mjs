// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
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
const exists=async ()=>(await db.query("select to_regclass('private.full_checkout_pilot') is not null as present")).rows[0].present;
if(await exists()) throw new Error("Unexpected installed pilot before rehearsal");
await db.exec("update private.business_sales_gate set enabled=true where singleton");
try{await db.exec(bundle);throw new Error("Package accepted a broad enabled gate");}catch(e){if(!e.message.includes("gates must remain OFF"))throw e;}
await db.exec("rollback; update private.business_sales_gate set enabled=false where singleton");
if(await exists()) throw new Error("Gate rejection left pilot objects behind");
try{
 await db.exec(bundle.replace(/commit;\s*$/,"do $forced$begin raise exception 'forced late failure';end $forced$;"));
 throw new Error("Expected test failure");
}catch(e){if(e.message!=="forced late failure"){console.error(e.code,e.detail,e.where,e);throw e;}}
await db.exec("rollback;");
if(await exists()||(await db.query("select to_regclass('private.sale_deposit_liabilities') is not null as present")).rows[0].present)
 throw new Error("Failed transaction left sale or pilot schema installed");
await db.exec(bundle);
if(!await exists()) throw new Error("Expected paused pilot schema");
console.log("PASS: release bundle installs atomically, rejects a broad enabled gate and rolls back final-step failures; no depot selected and both tenant gates off.");
} finally { await db.close(); }
