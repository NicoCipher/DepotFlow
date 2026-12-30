// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
const nativeRace = process.env.DEPOTFLOW_VERIFY_EXTRA_EMPTY_RACE === "1";
if (nativeRace && (process.env.GITHUB_ACTIONS === "true" ||
  ["DEPOTFLOW_VERIFY_EMPTY_INTAKE","DEPOTFLOW_VERIFY_BREWERY_SURPLUS","DEPOTFLOW_VERIFY_EMPTY_AGREEMENT"]
    .some(key => process.env[key] !== "1"))) {
  throw new Error("Native concurrency is a local rehearsal and requires the three empty-return fixtures");
}
let nativeClients;
async function createNativeDisposable() {
  const {default: EmbeddedPostgres} = await import("embedded-postgres");
  const {tmpdir} = await import("node:os");
  const {createServer} = await import("node:net");
  const {once} = await import("node:events");
  const listener = createServer().listen(0,"127.0.0.1");
  await once(listener,"listening");
  const {port} = listener.address();
  await new Promise((resolve,reject) => listener.close(error => error ? reject(error) : resolve()));
  const directory = fs.mkdtempSync(path.join(tmpdir(),"depotflow-extra-empty-race-"));
  const server = new EmbeddedPostgres({
    databaseDir: directory, user: "postgres", password: "disposable-only", port,
    persistent: false, onLog: () => {},
  });
  const clients = [];
  let started = false;
  async function close() {
    await Promise.allSettled(clients.map(client => client.end()));
    if (started) await server.stop();
    fs.rmSync(directory,{recursive:true,force:true});
  }
  try {
    await server.initialise();
    fs.appendFileSync(path.join(directory,"postgresql.conf"),"\nlisten_addresses='127.0.0.1'\nunix_socket_directories=''\n");
    await server.start();
    started = true;
    clients.push(server.getPgClient(),server.getPgClient(),server.getPgClient());
    await Promise.all(clients.map(client => client.connect()));
    const [owner,controller,reader] = clients;
    nativeClients = {owner,controller,reader};
    return { exec: sql => owner.query(sql), query: sql => owner.query(sql), close };
  } catch(error) {
    await close();
    throw error;
  }
}
const db=nativeRace ? await createNativeDisposable() : new PGlite({extensions:{pgcrypto,uuid_ossp}});
const go=async(file)=>{
  try {await db.exec(fs.readFileSync(file,"utf8"))}
  catch(e){console.error(file,e.message,e.code,e.detail,e.where,e.hint);throw new Error("Replay failed");}
};
try {
await go("supabase/tests/bootstrap.sql");
await go("supabase/tests/fixtures/bootstrap_storage_for_history.sql");
for(const file of fs.readdirSync("supabase/migrations").filter(f=>f.endsWith(".sql")).sort()){
 // The purchase migration follows these pinned release candidates in deployment.
 // It has independent disposable stock and pricing acceptance coverage.
 if(file==="20261210133000_stock_deliveries_with_cost.sql") continue;
 if(file.startsWith("20261030100000")) await go("supabase/tests/fixtures/tenant_client_maintenance_acl_before.sql");
 if(file.startsWith("20261018112000")) await db.exec("alter table auth.users owner to supabase_auth_admin; grant usage on schema auth to supabase_auth_admin");
 if(file.startsWith("20261018124000")) await db.exec("update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton; begin; set local depotflow.legacy_creation_cutover_attempt='confirmed'");
 await go("supabase/migrations/"+file);
}
for(const file of ["candidate-confirm-saved-opening-crates.sql","candidate-invited-depot-setup.sql","candidate-owner-starting-stock.sql"]) await go("docs/release-evidence/"+file);
await go("docs/release-evidence/candidate-post-on-hand-opening-stock.sql");
await go("docs/release-evidence/candidate-owner-empty-return-handoff.sql");
const sha256=s=>createHash("sha256").update(s).digest("hex");
const baseline=fs.readFileSync("docs/release-evidence/paused-full-checkout-release.sql","utf8");
if(sha256(baseline)!=="44b4843f41396470016a1b6cec6c0b6f7170401f31672f1fd1dcff952e061e08")
 throw new Error("Paused base changed; review before composing the release");
const access=fs.readFileSync("docs/release-evidence/candidate-original-checkout-access.sql","utf8");
if(!/^--[^\n]*\n--[^\n]*\nbegin;\n/.test(access)||!/\ncommit;\s*$/.test(access))
 throw new Error("Unexpected transaction boundary in original checkout access");
const scoped=access.replace(/^--[^\n]*\n--[^\n]*\nbegin;\n/,"").replace(/\ncommit;\s*$/,"");
const boundary="\ndo $release_result$";
if(baseline.split(boundary).length!==2) throw new Error("Paused base validation boundary changed");
const bundle=baseline.replace(boundary,()=> "\n-- BEGIN SOURCE: candidate-original-checkout-access.sql\n"+scoped+"\n"+boundary);
const accessExists=async ()=>(await db.query("select to_regprocedure('public.depot_original_checkout_access(uuid)') is not null as present")).rows[0].present;
const exists=async ()=>(await db.query("select to_regclass('private.full_checkout_pilot') is not null as present")).rows[0].present;
if(await exists()) throw new Error("Unexpected installed pilot before rehearsal");
await db.exec("update private.business_sales_gate set enabled=true where singleton");
try{await db.exec(bundle);throw new Error("Package accepted a broad enabled gate");}catch(e){if(!e.message.includes("gates must remain OFF"))throw e;}
await db.exec("rollback; update private.business_sales_gate set enabled=false where singleton");
if(await exists()||await accessExists()) throw new Error("Gate rejection left pilot objects behind");
try{
 await db.exec(bundle.replace(/commit;\s*$/,"do $forced$begin raise exception 'forced late failure';end $forced$;"));
 throw new Error("Expected test failure");
}catch(e){if(e.message!=="forced late failure"){console.error(e.code,e.detail,e.where,e);throw e;}}
await db.exec("rollback;");
if(await exists()||await accessExists()||(await db.query("select to_regclass('private.sale_deposit_liabilities') is not null as present")).rows[0].present)
 throw new Error("Failed transaction left sale or pilot schema installed");
await db.exec(bundle);
if(!await exists()||!await accessExists()) throw new Error("Expected paused pilot schema with scoped route access");
const verification=await db.query(`select
 (select not enabled and business_id is null from private.full_checkout_pilot where singleton) as pilot_off,
 (select not enabled from private.business_sales_gate where singleton) as sales_off,
 (select not enabled from private.business_customer_payment_gate where singleton) as payments_off,
 not has_function_privilege('anon','public.depot_original_checkout_access(uuid)','execute') as anonymous_denied,
 has_function_privilege('authenticated','public.depot_original_checkout_access(uuid)','execute') as owner_endpoint`);
if(!Object.values(verification.rows[0]).every(v=>v===true)) throw new Error("Release did not preserve pause and access boundaries");
// Exercise the separately approved follow-on on top of the exact historic
// bundle. Do not add these files to the emitted, checksum-pinned bundle.
await go("docs/release-evidence/candidate-owner-depot-crate-selling-prices.sql");
await go("supabase/tests/business-browser/verify_owner_crate_selling_prices.sql");
const postPrice=await db.query("select (select not enabled and business_id is null from private.full_checkout_pilot where singleton) and (select not enabled from private.business_sales_gate where singleton) and (select not enabled from private.business_customer_payment_gate where singleton) as still_paused");
if(postPrice.rows[0]?.still_paused!==true) throw new Error("Price setup changed paused checkout gates");
console.log("PASS: owner crate price release and fixture compose with the checksum-pinned paused checkout package.");
if (process.env.DEPOTFLOW_VERIFY_EMPTY_INTAKE === "1") {
  await go("docs/release-evidence/candidate-customer-empty-intake.sql");
  await go("docs/release-evidence/candidate-fix-empty-intake-grouping.sql");
  const intakeFixture="supabase/tests/business-browser/verify_customer_empty_intake.sql";
  if (!/\nrollback;\s*$/.test(fs.readFileSync(intakeFixture,"utf8"))) throw new Error("Return intake fixture must roll back");
  await go(intakeFixture);
  // Prove the already released owner price guard still works after intake is installed.
  await go("supabase/tests/business-browser/verify_owner_crate_selling_prices.sql");
  console.log("PASS: scoped atomic bottle repayment, audited full sets, and retry protection.");
}
if (process.env.DEPOTFLOW_VERIFY_BREWERY_SURPLUS === "1") {
  if (process.env.DEPOTFLOW_VERIFY_EMPTY_INTAKE !== "1") throw new Error("Surplus stock requires receipt intake");
  await go("docs/release-evidence/candidate-brewery-surplus-empty-stock.sql");
  const fixture="supabase/tests/business-browser/verify_brewery_surplus_empty_stock.sql";
  if (!/\nrollback;\s*$/.test(fs.readFileSync(fixture,"utf8"))) throw new Error("Surplus fixture must roll back");
  await go(fixture);
  console.log("PASS: idempotent, owner-scoped brewery stock postings leave physical SKU counts unchanged.");
}
if (process.env.DEPOTFLOW_VERIFY_EMPTY_AGREEMENT === "1") {
  if (process.env.DEPOTFLOW_VERIFY_EMPTY_INTAKE !== "1" || process.env.DEPOTFLOW_VERIFY_BREWERY_SURPLUS !== "1") throw new Error("Agreement release replay needs the intake and surplus release fixtures");
  await go("docs/release-evidence/candidate-owner-agreed-empty-settlement.sql");
  await go("docs/release-evidence/candidate-linked-empty-pickup-settlement.sql");
  await go("docs/release-evidence/candidate-customer-balance-history.sql");
  await go("docs/release-evidence/candidate-walk-in-sale.sql");
  await go("docs/release-evidence/candidate-walk-in-customer-link.sql");
  await go("docs/release-evidence/candidate-owner-depot-records-index.sql");
  const fixture="supabase/tests/business-browser/verify_owner_agreed_empty_settlement.sql";
  if (!/\nrollback;\s*$/.test(fs.readFileSync(fixture,"utf8"))) throw new Error("Agreement fixture must roll back");
  await go(fixture);
  // Reuse the deposit calculation without installing the separate V2 return
  // writers in this disposable checkout fixture.
  const protection = fs.readFileSync("validation/empties-settlement/candidate-protect-deposit-backed-empties.sql","utf8");
  const guard = protection.split("\ndo $protect$");
  if (guard.length !== 2 || !/\nrollback;\s*$/.test(protection) ||
      !/\nbegin;\ncreate function private\.deposit_reserved_empty_units\(/.test(guard[0]) ||
      !/from public,anon,authenticated,service_role;\s*$/.test(guard[0])) {
    throw new Error("Review the changed deposit reservation fixture before composing checkout");
  }
  await db.exec(guard[0] + "\ncommit;");
  await go("docs/release-evidence/candidate-checkout-older-empty-balances.sql");
  await go("docs/release-evidence/candidate-lock-checkout-older-empty-credits.sql");
  await go("docs/release-evidence/candidate-checkout-extra-empty-receipt-lines.sql");
  await go("docs/release-evidence/candidate-checkout-older-empty-credit-intents.sql");
  await go("docs/release-evidence/candidate-apply-checkout-older-empty-credits.sql");
  await go("docs/release-evidence/candidate-attach-checkout-older-empty-credit-receipt.sql");
  await go("docs/release-evidence/candidate-checkout-extra-empty-request-inputs.sql");
  await go("docs/release-evidence/candidate-attach-checkout-held-empty-receipt.sql");
  const extrasFixture="supabase/tests/business-browser/verify_checkout_older_empty_balances.sql";
  if (!/\nrollback;\s*$/.test(fs.readFileSync(extrasFixture,"utf8"))) throw new Error("Checkout quote fixture must roll back");
  await go(extrasFixture);
  console.log("PASS: separately held Goldberg, two Castle Lite bottles owed, and the exact NB crate credited or left unallocated without stock changes to held empties.");
  console.log("PASS: fixture-only extra-return composition preserves split tender, rejects changed replay and permits read-only recovery while checkout is paused.");
  console.log("PASS: held empties, older crate credit, previous-balance POS payment and shortage deposit stay separate on the same saved request.");
  console.log("PASS: paused recovery returns the original held-empties proof; ordinary receipts cannot substitute; a closed request posts nothing.");
  console.log("PASS: versioned owner status read works after pause; wrong depot and ordinary receipt rejected; no unknown request closed.");
  console.log("PASS: checkout older empties are scoped, stale and duplicate credits are rejected, and neither step writes stock or debt.");
  await go("supabase/tests/business-browser/verify_brewery_surplus_empty_stock.sql");
  console.log("PASS: agreed settlement and surplus stock compose without cross-depot or duplicate writes.");
}
if (nativeRace) {
  const {verifyExtraEmptyConcurrency} = await import("./check-paused-extra-empty-concurrency.mjs");
  await verifyExtraEmptyConcurrency(nativeClients);
}
if(process.env.GITHUB_ACTIONS==="true" && process.env.RUNNER_TEMP) {
 const output=path.join(process.env.RUNNER_TEMP,"depotflow-original-paused-evidence");
 fs.mkdirSync(output,{recursive:true});
 fs.writeFileSync(path.join(output,"paused-original-checkout.sql"),bundle);
 fs.writeFileSync(path.join(output,"SHA256SUMS"),sha256(bundle)+"  paused-original-checkout.sql\n");
 fs.writeFileSync(path.join(output,"validation.json"),JSON.stringify({commit:process.env.GITHUB_SHA,baseSha256:sha256(baseline),sha256:sha256(bundle),...verification.rows[0]},null,2)+"\n");
}
console.log("PASS: release bundle installs atomically, rejects a broad enabled gate and rolls back final-step failures; bundle starts with no depot selected and both tenant gates off.");
} finally { await db.close(); }
