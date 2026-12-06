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
// The candidate must stop rather than patch an unreviewed hosted writer.
const candidate=fs.readFileSync("docs/release-evidence/candidate-scoped-checkout-gate.sql","utf8");
const {rows:[{source}]}=await db.query(
  "select pg_get_functiondef('private.business_sale_write_allowed(uuid,uuid)'::regprocedure) source");
await db.exec("begin");
try {
  await db.exec(source.replace("select p_business_id", "select  p_business_id"));
  await db.exec(candidate.replace(/^begin;/m,"").replace(/commit;\s*$/,""));
  throw new Error("Candidate did not reject changed baseline");
} catch (error) {
  if (!String(error.message).includes("Checkout baseline changed")) throw error;
} finally {
  await db.exec("rollback");
}
await go("docs/release-evidence/candidate-scoped-checkout-gate.sql");
await go("supabase/tests/business-browser/verify_scoped_checkout_gate.sql");
console.log("PASS: scoped gate defaults off, another owner cannot sell, exact retry records one sale and empty return");
} finally {await db.close();}
