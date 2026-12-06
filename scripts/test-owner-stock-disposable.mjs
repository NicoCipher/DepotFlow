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
await go("docs/release-evidence/candidate-reconcile-verified-bare-crates.sql");
await go("docs/release-evidence/candidate-depot-deposit-terms.sql");
await go("docs/release-evidence/candidate-owner-deposit-price-settings.sql");
const postingFixture=fs.readFileSync("supabase/tests/business-browser/verify_owner_starting_stock.sql","utf8");
if (!/\nrollback;\s*$/.test(postingFixture)) throw new Error("Posting fixture must roll back");
const reconcile=fs.readFileSync("supabase/tests/business-browser/verify_reconcile_bare_crates.sql","utf8");
const depositTerms=fs.readFileSync("supabase/tests/business-browser/verify_depot_deposit_terms.sql","utf8");
const depositSettings=fs.readFileSync("supabase/tests/business-browser/verify_depot_deposit_price_settings.sql","utf8");
await db.exec(postingFixture.replace(/\nrollback;\s*$/,()=>`\n${reconcile}\n${depositTerms}\n${depositSettings}\nrollback;`));
console.log("PASS: tenant-owned deposit rates, exact packaging, isolated settings saves and stale-write protection");
console.log("PASS: verified bare-crate reconciliation, audit replay and stock conflict protection");
await go("docs/release-evidence/candidate-auto-link-exact-opening-crates.sql");
await go("supabase/tests/business-browser/verify_auto_link_exact_opening_crates.sql");
console.log("PASS: exact crate publication preserves counts and leaves other matches for review");
console.log("PASS: two normal invited-depot flows with stock posting");
await go("docs/release-evidence/candidate-sale-deposit-liability.sql");
await go("docs/release-evidence/candidate-exact-deposit-returns.sql");
await go("docs/release-evidence/candidate-deposit-refund-payout.sql");
await go("docs/release-evidence/candidate-owner-deposit-return-receipts.sql");
await go("docs/release-evidence/candidate-record-customer-deposit-return.sql");
await go("docs/release-evidence/candidate-owner-record-refund.sql");
const chargeFixture=fs.readFileSync("supabase/tests/business-browser/verify_sale_deposit_liability.sql","utf8");
if (!/\nrollback;\s*$/.test(chargeFixture)) throw new Error("Deposit fixture must roll back");
const exactReturns=fs.readFileSync("supabase/tests/business-browser/verify_exact_deposit_returns.sql","utf8");
const payout=fs.readFileSync("supabase/tests/business-browser/verify_deposit_refund_payout.sql","utf8");
const receiptView=fs.readFileSync("supabase/tests/business-browser/verify_customer_deposit_return_receipts.sql","utf8");
const recordReturn=fs.readFileSync("supabase/tests/business-browser/verify_record_customer_deposit_return.sql","utf8");
const atomicCheckout=fs.readFileSync("docs/release-evidence/candidate-atomic-deposit-checkout.sql","utf8").replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const checkoutRates=fs.readFileSync("docs/release-evidence/candidate-checkout-deposit-rates.sql","utf8").replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const checkoutRatesTest=fs.readFileSync("supabase/tests/business-browser/verify_checkout_deposit_rates.sql","utf8");
const atomicTest=fs.readFileSync("supabase/tests/business-browser/verify_atomic_deposit_checkout.sql","utf8");
const confirmRefund=fs.readFileSync("supabase/tests/business-browser/verify_customer_refund_paid.sql","utf8");
await db.exec(chargeFixture.replace(/\nrollback;\s*$/,()=>`\n${exactReturns}\n${payout}\n${receiptView}\n${recordReturn}\n${confirmRefund}\n${atomicCheckout}\n${atomicTest}\n${checkoutRates}\n${checkoutRatesTest}\ncommit;`));
// This process-local database is discarded below. Use a new transaction to
// simulate a later browser request after the checkout actually committed.
await db.exec(`do $committed$
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 if not public.check_business_deposit_sale_request('a7300000-0000-4000-9000-000000000001',
   'a7300000-0000-4000-9000-000000000109') @> '{"status":"saved","total":8000,"paid":7500,"owing":500,"deposit":{"amount":4500,"method":"transfer"}}'
 then raise exception 'A new request did not recover the committed receipt'; end if;
end $committed$;`);
await go("docs/release-evidence/candidate-verify-deposit-receipt.sql");
await go("supabase/tests/business-browser/verify_deposit_receipt.sql");
await go("docs/release-evidence/candidate-tenant-split-checkout.sql");
await go("supabase/tests/business-browser/verify_tenant_split_checkout.sql");
await go("supabase/tests/business-browser/verify_deposit_rate_isolation.sql");
await go("docs/release-evidence/candidate-tenant-checkout-previous-balance.sql");
await go("supabase/tests/business-browser/verify_tenant_checkout_previous_balance.sql");
console.log("PASS: atomic previous-balance payment, split drinks, separate deposit, both gates, stale balance, replay and verification");

console.log("PASS: a stale unrelated crate does not block verified crates or a bottle-only deposit; needed stale crate rolls back");

console.log("PASS: tenant split payments, separate refundable deposit, exact retry, browser recovery, immutable receipt and atomic rollback");

console.log("PASS: public receipt preserves original deposit and hides private references");
console.log("PASS: atomic sale and deposit; checkout rollback and committed receipt recovery while paused");
console.log("PASS: owner-confirmed refund appears once; wrong customer and transfer failures are rejected");
console.log("PASS: same customer and product retain distinct receipt rates and progress");
console.log("PASS: one owner-recorded refund payment with evidence and no sale or debt effects");
console.log("PASS: partial empties update stock; only completed exact sets earn credit; late failures roll back");
console.log("PASS: exact deposit payment posts once and does not alter drink revenue or credit");
} finally {await db.close();}
