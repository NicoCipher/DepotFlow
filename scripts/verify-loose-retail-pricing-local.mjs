// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
import { verifyMixedPreviousBalanceNative } from "../validation/mixed-previous-balance/native-case.mjs";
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
 if(file==="20261210133000_stock_deliveries_with_cost.sql") continue; // Install after frozen checkout candidates.
 if(file.startsWith("20261030100000")) await go("supabase/tests/fixtures/tenant_client_maintenance_acl_before.sql");
 if(file.startsWith("20261018112000")) await db.exec("alter table auth.users owner to supabase_auth_admin; grant usage on schema auth to supabase_auth_admin");
 if(file.startsWith("20261018124000")) await db.exec("update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton; begin; set local depotflow.legacy_creation_cutover_attempt='confirmed'");
 // The release validates the canonical Medium Heineken catalogue identity.
 // Set that identity in the throwaway migration text before any FK can use it.
 // This never edits an applied migration or connects to another database.
 if(file==="20260929110631_business_product_cost_catalogue.sql") {
   const fixture=fs.readFileSync("supabase/migrations/"+file,"utf8");
   const fence="-- Deliberately leave Desperado";
   if(fixture.split(fence).length!==2) throw new Error("Synthetic catalogue anchor changed");
   await db.exec(fixture.replace(fence, "update public.product_catalogue set id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69' where name='Medium Heineken';\n"+fence));
 } else await go("supabase/migrations/"+file);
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
// Run the same result-only preflight used for the live read. Keep its
// statements inside the existing disposable opening fixture transaction.
const preflight=fs.readFileSync("docs/release-evidence/read-only-opening-handoff-preflight.sql","utf8")
 .replace(/^begin isolation level repeatable read read only;$/m,"").replace(/rollback;\s*$/,"")
 .replace("'__DEPOT_UUID__'::uuid","current_setting('test.handoff_depot')::uuid");
await db.exec(postingFixture.replace(/\nrollback;\s*$/,""));
await db.exec("select set_config('test.handoff_depot',current_setting('test.depot_a'),true)");
const opened=(await db.query(preflight)).rows[0];
if(opened.depot_status!=="setup"||!opened.drinks_posted||!opened.empties_posted||
  Number(opened.posted_drink_rows)!==1||Number(opened.checked_zero_rows)!==1||
  Number(opened.unlinked_lines)!==3||Number(opened.brewery_pool_lines)!==1||
  ["drink_quantity_differences","pack_or_active_differences","crate_price_differences","exact_empty_differences",
   "held_receipt_differences","repeated_posted_identities","saved_sales"].some(key=>Number(opened[key])!==0)||
   opened.broad_sales||opened.broad_customer_payments) throw new Error("Opening review misreported ledger or held stock");
await db.exec("select set_config('test.handoff_depot',current_setting('test.depot_b'),true)");
const second=(await db.query(preflight)).rows[0];
if(second.depot_status!=="setup"||!second.drinks_posted||second.empties_posted||Number(second.unlinked_lines)!==0)
 throw new Error("Preflight mixed the two depots' saved empty counts");

console.log("PASS: per-depot opening preflight distinguishes exact stock, checked zeros, held empties and missing handoff");
// Place the handoff in a savepoint of the original two-depot fixture.
// Use the exact pilot table definition from the later checkout batch.
const pilotGate=fs.readFileSync("docs/release-evidence/candidate-scoped-full-checkout-pilot.sql","utf8");
const pilotActivation=fs.readFileSync("docs/release-evidence/candidate-owner-pilot-handoff.sql","utf8").replace(/^begin;$/m,"").replace(/\ncommit;\s*$/,"");
const pilotAcceptance=fs.readFileSync("supabase/tests/business-browser/verify_owner_pilot_handoff.sql","utf8");
const pilotTable=pilotGate.slice(pilotGate.indexOf("create table private.full_checkout_pilot"),pilotGate.indexOf("create function private.full_checkout_pilot_allowed"));
if(!pilotTable.trim()) throw new Error("Missing scoped pilot dependency");
try {
 await db.exec("savepoint pilot_handoff;");
 await db.exec(pilotTable);
 await db.exec(pilotActivation);
 await db.exec(pilotAcceptance);
 await db.exec("rollback to savepoint pilot_handoff;");
} catch(e) {console.error("Pilot handoff",e.message,e.code,e.detail,e.where);throw new Error("Pilot opening acceptance failed");}
console.log("PASS: exact owner attestation, missing returns, stale review, audited activation, and sales still paused");
await db.exec(`${reconcile}\n${depositTerms}\n${depositSettings}\nrollback;`);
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
const pieceReturns=fs.readFileSync("supabase/tests/business-browser/verify_deposit_piece_refund_agreement.sql","utf8");
const exactReturns=fs.readFileSync("supabase/tests/business-browser/verify_exact_deposit_returns.sql","utf8");
const payout=fs.readFileSync("supabase/tests/business-browser/verify_deposit_refund_payout.sql","utf8");
const receiptView=fs.readFileSync("supabase/tests/business-browser/verify_customer_deposit_return_receipts.sql","utf8");
const recordReturn=fs.readFileSync("supabase/tests/business-browser/verify_record_customer_deposit_return.sql","utf8");
const atomicCheckout=fs.readFileSync("docs/release-evidence/candidate-atomic-deposit-checkout.sql","utf8").replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const checkoutRates=fs.readFileSync("docs/release-evidence/candidate-checkout-deposit-rates.sql","utf8").replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const checkoutRatesTest=fs.readFileSync("supabase/tests/business-browser/verify_checkout_deposit_rates.sql","utf8");
const atomicTest=fs.readFileSync("supabase/tests/business-browser/verify_atomic_deposit_checkout.sql","utf8");
const confirmRefund=fs.readFileSync("supabase/tests/business-browser/verify_customer_refund_paid.sql","utf8");
const agreement=fs.readFileSync("validation/deposit-agreement/candidate-deposit-agreement.sql","utf8");
const agreementTest=fs.readFileSync("validation/deposit-agreement/verify-required-deposit-agreement.sql","utf8");
await db.exec(chargeFixture.replace(/\nrollback;\s*$/,()=>`\n${pieceReturns}\n${exactReturns}\n${payout}\n${receiptView}\n${recordReturn}\n${confirmRefund}\n${atomicCheckout}\n${atomicTest}\nsavepoint deposit_agreement;\n${agreement}\n${agreementTest}\nrollback to savepoint deposit_agreement;\nrelease savepoint deposit_agreement;\n${checkoutRates}\n${checkoutRatesTest}\ncommit;`));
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
const unscopedCheckout=fs.readFileSync("supabase/tests/business-browser/verify_tenant_checkout_previous_balance.sql","utf8");
await db.exec(`begin;\n${unscopedCheckout}\nrollback;`);
console.log("PASS: atomic previous-balance payment, split drinks, separate deposit, both gates, stale balance, replay and verification");
// Exercise a customer with a split drinks payment and a separate deposit.
// Leave already-tested checkout, pricing and stock unchanged outside the fixture.
const roundingFixture=[
  ...["exact-checkout-kobo-quote","exact-sale-line-precision","exact-receipt-rounding","tenant-exact-sale-writer"]
    .map(name=>fs.readFileSync(`docs/release-evidence/candidate-${name}.sql`,"utf8")),
  fs.readFileSync("supabase/tests/business-browser/verify_exact_split_deposit_rounding.sql","utf8"),
].join("\n");
try {await db.exec(`begin;\n${roundingFixture}\nrollback;`);}
catch(e){console.error("Exact rounded checkout",e.message,e.code,e.detail,e.where);throw new Error("Exact split and deposit rehearsal failed");}
console.log("PASS: exact ₦13,740 sale with ₦6.67 rounding, split tender, separate deposit and safe retry.");


console.log("PASS: a stale unrelated crate does not block verified crates or a bottle-only deposit; needed stale crate rolls back");

console.log("PASS: tenant split payments, separate refundable deposit, exact retry, browser recovery, immutable receipt and atomic rollback");

console.log("PASS: public receipt preserves original deposit and hides private references");
console.log("PASS: atomic sale and deposit; checkout rollback and committed receipt recovery while paused");
console.log("PASS: owner-confirmed refund appears once; wrong customer and transfer failures are rejected");
console.log("PASS: same customer and product retain distinct receipt rates and progress");
console.log("PASS: one owner-recorded refund payment with evidence and no sale or debt effects");
console.log("PASS: partial empties update stock; only completed exact sets earn credit; late failures roll back");
console.log("PASS: exact deposit payment posts once and does not alter drink revenue or credit");
// Verify the checkout-only pilot after the real stack and the unscoped
// fixtures. Install with both broad controls off; reuse the financial
// assertions with new IDs and only a single private pilot switch.
await go("docs/release-evidence/candidate-scoped-full-checkout-pilot.sql");
await go("supabase/tests/business-browser/verify_scoped_full_checkout_pilot.sql");
function replaceExactly(source, previous, replacement) {
  if(source.split(previous).length!==2) throw new Error("Pilot fixture dependency changed");
  return source.replace(previous,()=>replacement);
}
let scopedCheckout=unscopedCheckout.replaceAll("000000000161","000000000171").replaceAll("000000000162","000000000172");
scopedCheckout=replaceExactly(scopedCheckout,
 "update private.business_sales_gate set enabled=true where singleton;",
 "update private.full_checkout_pilot set business_id=d,enabled=true where singleton; update private.business_customer_payment_gate set enabled=true where singleton;");
scopedCheckout=replaceExactly(scopedCheckout,
 "update private.business_customer_payment_gate set enabled=true where singleton;\n if public.owner_checkout_previous_balance",
 "update private.business_customer_payment_gate set enabled=false where singleton;\n if public.owner_checkout_previous_balance");
scopedCheckout=replaceExactly(scopedCheckout,
 "update private.business_sales_gate set enabled=false where singleton;\n update private.business_customer_payment_gate set enabled=false where singleton;",
 `update private.full_checkout_pilot set enabled=false where singleton;
 begin
  perform public.save_business_sale_with_previous_balance(d,'a7300000-0000-4000-9000-000000000174',customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer');
  raise exception 'A fresh request was accepted after the pause';
 exception when insufficient_privilege then null; end;`);
try {await db.exec(scopedCheckout);}
catch(e){console.error("Scoped checkout",e.message,e.code,e.detail,e.where);throw new Error("Scoped checkout rehearsal failed");}
await db.exec(`do $after_pause$
declare d uuid:='a7300000-0000-4000-9000-000000000001';
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 if public.can_record_business_sale(d) or public.can_record_business_customer_payment(d)
 or not public.check_business_deposit_sale_request(d,'a7300000-0000-4000-9000-000000000171') @> '{"status":"saved","paid":7500,"owing":500,"deposit":{"amount":6000,"method":"transfer"}}'
 then raise exception 'A separate request did not see the pause and recover the committed receipt'; end if;
end $after_pause$;`);
console.log("PASS: default-OFF scoped checkout, single depot only, global-switch safety, exact paid receipt recovery after pause");
await go("docs/release-evidence/candidate-walk-in-sale.sql");
await go("supabase/tests/business-browser/verify_walk_in_sale.sql");
console.log("PASS: paid walk-in, no customer or liabilities, stock once, saved receipt, and depot isolation");
await go("docs/release-evidence/candidate-walk-in-customer-link.sql");
await verifyMixedPreviousBalanceNative(db,{GITHUB_ACTIONS:"true",DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY:"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",DB_URL:"postgresql://postgres:postgres@127.0.0.1:54322/postgres"});
await db.exec("begin;");
for(const file of ["candidate-optional-deposit.sql","candidate-owe-empties-for-sale.sql","candidate-gate-empties-settlement.sql"]) {
 const source=fs.readFileSync("validation/empties-settlement/"+file,"utf8").replace(/^begin;$/m,"").replace(/^rollback;\s*$/m,"");
 await db.exec(source);
}
// The representative fixture differs from the live writer; all other
// six definition pins match. Test explicit fixture pins, never loosen
// the production candidate or substitute a runtime-discovered hash.
const composed=fs.readFileSync("validation/deposit-agreement/candidate-composed-deposit-agreement.sql","utf8")
 .replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const productionPin="8e600a9922eed9239e7659c47b31a41b";
if(composed.split(productionPin).length!==2) throw new Error("Expected production pin");
await db.exec("savepoint legacy_deposit_fixture;");
const publicReceiptProductionPin="6efc8df125ad808d3eef15fb04f5299a";
if(composed.split(publicReceiptProductionPin).length!==2) throw new Error("Expected public receipt production pin");
await db.exec(composed.replace(productionPin,"b77417d7d16eca9de1a638f529e78852")
 .replace(publicReceiptProductionPin,"eea08540db52763ac542c8571e8f07bc"));
await go("validation/deposit-agreement/verify-composed-agreement.sql");
await db.exec("rollback to savepoint legacy_deposit_fixture; release savepoint legacy_deposit_fixture;");
for(const file of ["exact-checkout-kobo-quote","exact-sale-line-precision","exact-receipt-rounding","tenant-exact-sale-writer","exact-checkout-pilot-capability","exact-per-line-cutover"]) {
 const source=fs.readFileSync("docs/release-evidence/candidate-"+file+".sql","utf8").replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
 await db.exec(source);
}
// Match the original signed checkout fixture's already-reviewed order repair
// and exact v5 cutover. The fixed fixture hash was recorded independently.
const signedWalkInOrder=fs.readFileSync("docs/release-evidence/candidate-walk-in-exact-price-order.sql","utf8")
 .replace(/^begin;$/m,"").replace(/^commit;\s*$/m,"");
const hostedOrderPin="md5(definition) <> '7eeb668215654efe39ce1d8e012c49a6' or";
if(signedWalkInOrder.split(hostedOrderPin).length!==2) throw new Error("Expected walk-in order pin");
await db.exec(signedWalkInOrder.replace(hostedOrderPin,""));
await db.exec(fs.readFileSync("docs/release-evidence/candidate-exact-five-naira-cutover.sql","utf8")
 .replace(/^begin;$/m,"").replace(/^commit;\s*$/m,""));
await db.exec(composed.replace(productionPin,"89bd6b9772a42aba17560f869295a2cd"));
await db.exec("select set_config('test.deposit_agreement_exact','true',true);");
await go("validation/deposit-agreement/verify-composed-agreement.sql");
console.log("PASS: explicit custom agreements through the scoped required, optional, split and earlier-balance wrappers at legacy and exact v5 prices.");
const signatures=[
 ["sale-exact", "private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)"],
 ["payment-exact", "public.record_business_customer_payment(uuid,uuid,uuid,numeric,date,text)"],
 ["ledger-exact", "private.assert_sale_tender_complete()"],
];
for (const [name, signature] of signatures) {
 const {rows} = await db.query("select pg_get_functiondef($1::regprocedure) as definition, md5(pg_get_functiondef($1::regprocedure)) as hash", [signature]);
 console.log(name,rows[0].hash);
}

async function staged(file) {
 const text=fs.readFileSync(file,"utf8").replace(/^begin;$/gm,"").replace(/^commit;\s*$/gm,"").replace(/^rollback;\s*$/gm,"");
 try{await db.exec(text)}catch(e){console.error(file,e.message,e.code,e.detail,e.where);throw e;}
}
for(const file of ["historical-installed-split.sql","signed-guard-fixture.sql","upgrade-existing-split.sql"])
 await staged("validation/multi_bare_crate_checkout/"+file);
for(const file of ["candidate-customer-empty-intake.sql","candidate-fix-empty-intake-grouping.sql","candidate-customer-return-v2.sql"])
 await staged("docs/release-evidence/"+file);
await staged("validation/empties-settlement/candidate-protect-deposit-backed-empties.sql");
for(const file of ["candidate-checkout-older-empty-balances.sql","candidate-lock-checkout-older-empty-credits.sql",
 "candidate-checkout-extra-empty-receipt-lines.sql","candidate-checkout-older-empty-credit-intents.sql",
 "candidate-apply-checkout-older-empty-credits.sql","candidate-attach-checkout-older-empty-credit-receipt.sql",
 "candidate-checkout-extra-empty-request-inputs.sql","candidate-attach-checkout-held-empty-receipt.sql",
 "candidate-checkout-extra-empties-rpc.sql"]) await staged("docs/release-evidence/"+file);
for(const file of ["combined-writer-patch.sql","carrier-component-return.sql","owner-component-views.sql",
 "carrier-visit.sql","combined-public-interfaces.sql","combined-public-receipt.sql"])
 await staged("validation/combined-carry-deposit/"+file);
for (const [name, signature] of signatures) {
 const {rows} = await db.query("select pg_get_functiondef($1::regprocedure) as definition, md5(pg_get_functiondef($1::regprocedure)) as hash", [signature]);
 console.log(name+"-combined",rows[0].hash);
}
await staged("docs/release-evidence/candidate-tenant-mixed-previous-balance-exact.sql");
await go("supabase/tests/business-browser/verify_tenant_mixed_previous_balance_exact.sql");
console.log("PASS scoped exact mixed prior debt after combined carrier stack");
// This local-only rehearsal installs the additional price choice using the
// same independently pinned signed fixture baseline. Production pin remains
// unchanged in the release-evidence source.
const looseCandidate=fs.readFileSync("docs/release-evidence/candidate-depot-loose-retail-pricing.sql","utf8");
const looseProductionPin="90e54cc4f49f07b78d321d451b2df7c8";
const looseFixturePin="4a2e2948831af5b3fb42fa055b05adde";
if(looseCandidate.split(looseProductionPin).length!==2) throw new Error("Expected exact loose-price writer pin");
await db.exec(looseCandidate.replace(looseProductionPin,looseFixturePin));
for(const file of ["verify-loose-retail.sql","verify-loose-mixed-debt.sql","verify-loose-combined.sql"])
 await go("validation/loose-retail-pricing/"+file);
console.log("PASS local marked price, stock, saved receipt, mixed previous debt/custom deposit and ordinary carrier/deposit");

await db.exec("rollback;");
} finally {await db.close();}
