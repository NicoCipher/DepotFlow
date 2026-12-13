// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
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
await db.exec("savepoint packing_opening_provenance;");
await db.exec(pilotTable);
await db.exec(pilotActivation);
for (const name of ["packing-crate-ledger", "packing-source-revision"]) {
  const candidate = fs.readFileSync("docs/release-evidence/candidate-" + name + ".sql","utf8");
  if (!/^begin;/m.test(candidate) || !/\ncommit;\s*$/.test(candidate))
    throw new Error("Packing candidate transaction shape changed");
  await db.exec(candidate.replace(/^begin;$/m,"").replace(/\ncommit;\s*$/,""));
}
await go("docs/release-evidence/verify-packing-opening-provenance.sql");
await db.exec("rollback to savepoint packing_opening_provenance;");
console.log("PASS: a held opening crate cannot move into packing; verified posting and active transfer conserve one crate.");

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
const walkInFixture=fs.readFileSync("supabase/tests/business-browser/verify_walk_in_sale.sql","utf8");
const linkFixture=fs.readFileSync("supabase/tests/business-browser/verify_walk_in_customer_link.sql","utf8");
await db.exec(walkInFixture.replace(/\nrollback;\s*$/,()=>`\n${linkFixture}\nrollback;`));
console.log("PASS: name-only customer, linked walk-in, unchanged receipt and stock, replay and owner isolation.");
await go("docs/release-evidence/candidate-pilot-money-brought-forward.sql");
await go("supabase/tests/business-browser/verify_pilot_money_brought_forward.sql");
console.log("PASS: active scoped customer opening is atomic, retry-safe and not a sale or payment.");
await go("docs/release-evidence/candidate-scoped-pilot-stock-receiving.sql");
await go("supabase/migrations/20261210133000_stock_deliveries_with_cost.sql");
await go("supabase/tests/business-browser/verify_scoped_pilot_stock_receiving.sql");
console.log("PASS: scoped historical receiving adds 72 bottles, uses three exact empties, and replays once.");
await go("docs/release-evidence/candidate-customer-empty-intake.sql");
await go("docs/release-evidence/candidate-fix-empty-intake-grouping.sql");
await go("docs/release-evidence/candidate-brewery-surplus-empty-stock.sql");
await go("docs/release-evidence/candidate-owner-agreed-empty-settlement.sql");
await go("docs/release-evidence/candidate-brewery-returns-purchases.sql");
await go("supabase/tests/business-browser/verify_brewery_returns_purchases.sql");
console.log("PASS: all brewery returns are posted once and can be spent explicitly in tenant purchases.");
await go("docs/release-evidence/candidate-opening-brewery-stock-carry-forward.sql");
await go("supabase/tests/business-browser/verify_opening_brewery_stock_carry_forward.sql");
console.log("PASS: confirmed opening sets carry forward once by brewery; loose, stale and oversized records are excluded.");
await go("docs/release-evidence/candidate-first-catalogue-purchases.sql");
await go("docs/release-evidence/candidate-first-catalogue-linked-returns.sql");
await go("docs/release-evidence/candidate-first-medium-nb-pool-purchase.sql");
await go("supabase/tests/business-browser/verify_first_medium_nb_pool_purchase.sql");
await go("docs/release-evidence/candidate-repeat-medium-nb-purchases.sql");
await go("supabase/tests/business-browser/verify_repeat_medium_nb_purchases.sql");
console.log("PASS: exact Medium NB SQL preserves repeat receipts, stock, stale checks and depot isolation");

for (const name of [
  "exact-checkout-kobo-quote", "exact-sale-line-precision", "exact-receipt-rounding",
  "tenant-exact-sale-writer", "exact-checkout-pilot-capability", "exact-per-line-cutover",
  "walk-in-exact-price-order",
]) await go("docs/release-evidence/candidate-"+name+".sql");
await go("docs/release-evidence/candidate-packing-crate-ledger.sql");
await go("docs/release-evidence/candidate-packing-source-revision.sql");
await go("docs/release-evidence/candidate-count-physical-crates-with-packing.sql");
await go("docs/release-evidence/candidate-owner-packing-count-review.sql");
const scopedCountFixture = fs.readFileSync("docs/release-evidence/verify-packing-scoped-v4.sql","utf8");
const packingCountPreviewAssertions = fs.readFileSync("docs/release-evidence/verify-owner-packing-count-review.sql","utf8");
if (!/\nrollback;\s*$/.test(scopedCountFixture)) throw new Error("Packing Count preview fixture must roll back");

const countRecoveryRoot = process.env.DEPOTFLOW_PINNED_COUNT_RECOVERY_FIXTURE;
if (countRecoveryRoot) {
  const pin = [
    ["check", "36fda14735c306984a8d321d68623b14430523e13e984b7898973a22aa5039f5"],
    ["close", "cc9d34b4a01ceb4ed23039931520c7c00c526e482e05823033fdd64852d55374"],
  ];
  for (const [name, digest] of pin) {
    const bytes = fs.readFileSync(join(countRecoveryRoot, "docs/release-evidence",
      "candidate-" + name + "-business-empty-crate-count.sql"));
    if (createHash("sha256").update(bytes).digest("hex") !== digest)
      throw new Error("Pinned count recovery fixture changed: " + name);
    await db.exec(bytes.toString("utf8"));
  }
  await go("docs/release-evidence/candidate-compose-crate-count-recovery.sql");
  await go("docs/release-evidence/candidate-owner-registered-packing-count-write.sql");
  const countWriteAssertions = fs.readFileSync("docs/release-evidence/verify-owner-registered-packing-count-write.sql","utf8");
  const recoveryAssertions = fs.readFileSync("docs/release-evidence/verify-composed-crate-count-recovery.sql","utf8");
  await db.exec(scopedCountFixture.replace(/\nrollback;\s*$/, () => "\n" + recoveryAssertions + "\n" + packingCountPreviewAssertions + "\n" + countWriteAssertions + "\nrollback;"));
  console.log("PASS: scoped Count write works with the broad gate off; an ordinary direct count is denied and its own scoped receipt survives pause.");
  console.log("PASS: full-schema composed count recovers original date and packing split, denies another owner, and rolls back after cancellation.");
} else {
  await db.exec(scopedCountFixture.replace(/\nrollback;\s*$/, () => "\n" + packingCountPreviewAssertions + "\nrollback;"));
}
console.log("PASS: exact registered Count preview is read-only, default disabled, and scoped to owner and crate.");
console.log("PASS: physical count of three preserves two ordinary and one reserved packing crate.");
console.log("PASS: packing stock reclassification rejects stale 2→1→2 reviews and preserves exact replay.");
console.log("PASS: scoped v4 named packing saves exactly once with original receipt and rolls back on shortage.");
await go("docs/release-evidence/candidate-packing-deposit-quote.sql");
await go("docs/release-evidence/verify-packing-deposit-quote.sql");
console.log("PASS: packing quote uses exact owner crate-only rates; stale, changed, and forged terms are rejected.");
await go("docs/release-evidence/candidate-paid-packing-checkout.sql");
await go("docs/release-evidence/candidate-packing-checkout-recovery.sql");
await go("docs/release-evidence/candidate-packing-checkout-options.sql");
await go("docs/release-evidence/candidate-scoped-packing-save.sql");
await go("docs/release-evidence/candidate-owner-save-packing-checkout.sql");
await go("docs/release-evidence/verify-owner-save-packing-checkout-acl.sql");
const scopedPackingPath="docs/release-evidence/verify-scoped-packing-save.sql";
const scopedPackingFixture=fs.readFileSync(scopedPackingPath,"utf8");
if(!scopedPackingFixture.includes("private.save_scoped_paid_packing(")||!scopedPackingFixture.includes("private.save_scoped_no_deposit_packing(")
   ||!/\nrollback;\s*$/.test(scopedPackingFixture)) throw new Error("Unexpected scoped packing fixture");
await db.exec(scopedPackingFixture
 .replace(/(?<!\x27)private\.save_scoped_paid_packing\(/g,"public.owner_save_paid_packing_checkout(")
 .replace(/(?<!\x27)private\.save_scoped_no_deposit_packing\(/g,"public.owner_save_no_deposit_packing_checkout("));
console.log("PASS: owner packing write candidates preserve scope, pause, exact paid receipt and replay without a fallback.");
await go("docs/release-evidence/verify-scoped-packing-save.sql");
console.log("PASS: packing save honors the scoped pause and can recover the original receipt.");
const packingPaidFixture=fs.readFileSync("docs/release-evidence/verify-paid-packing-checkout.sql","utf8");
if (!/\nrollback;\s*$/.test(packingPaidFixture)) throw new Error("Paid packing fixture must roll back by default");
await db.exec(packingPaidFixture.replace(/\nrollback;\s*$/, "\ncommit;"));
await go("docs/release-evidence/verify-packing-checkout-recovery.sql");
console.log("PASS: separate Check Sale request recovers paid packing while paused without saving again or exposing another depot.");
console.log("PASS: scoped paid packing records a separate tender exactly once, never adds to drink revenue or customer debt.");
await go("docs/release-evidence/verify-combined-packing-deposits.sql");
console.log("PASS: distinct ordinary and packing deposits commit together or both roll back; recovery and retry preserve each amount.");
await go("docs/release-evidence/verify-packing-split-and-old-balance.sql");
const mixedPackingFixture=fs.readFileSync("docs/release-evidence/verify-packing-split-and-old-balance.sql","utf8");
const exactOwnerAnchor=" perform set_config('request.jwt.claim.sub',owner,true);";
if(mixedPackingFixture.split(exactOwnerAnchor).length!==2||!mixedPackingFixture.includes("private.save_named_sale_with_paid_packing(")
   ||!/\nrollback;\s*$/.test(mixedPackingFixture)) throw new Error("Unexpected mixed packing fixture");
await db.exec(mixedPackingFixture
 .replace(exactOwnerAnchor,exactOwnerAnchor+"\n insert into private.packing_checkout_gate(business_id,enabled) values(d,true) on conflict(business_id) do update set enabled=true;")
 .replaceAll("private.save_named_sale_with_paid_packing(","public.owner_save_paid_packing_checkout("));
console.log("PASS: split drink tender, previous balance, and both deposit receipts save and recover atomically.");
await go("docs/release-evidence/candidate-owner-packing-return.sql");
await go("docs/release-evidence/verify-owner-packing-return.sql");
console.log("PASS: owner packing return restores one crate and records refund due without paying it.");
await go("docs/release-evidence/candidate-packing-refund-record.sql");
await db.exec("begin; set local statement_timeout='5s'; select private.seed_scoped_packing_refund_claims('a7300000-0000-4000-9000-000000000001'); commit;");
await go("docs/release-evidence/verify-packing-refund-record.sql");
await go("docs/release-evidence/candidate-owner-service-packing-obligations.sql");
await go("docs/release-evidence/verify-owner-service-packing-obligations.sql");
await go("docs/release-evidence/candidate-owner-packing-account-summary.sql");
await go("docs/release-evidence/verify-owner-packing-account-summary.sql");
await go("docs/release-evidence/candidate-owner-packing-account-access.sql");
await go("docs/release-evidence/verify-owner-packing-account-access.sql");
await go("docs/release-evidence/candidate-owner-packing-receipt.sql");
await go("docs/release-evidence/verify-owner-packing-receipt.sql");
console.log("PASS: selected owner reads immutable carry-crate sale receipt, ordinary receipt and paid deposit independently of issuance.");
console.log("PASS: owner-only packing balance access survives paused or removed issuance gate; unrelated depots remain off.");
console.log("PASS: a signed owner retains an exact packing debt summary after issuance pauses, with bounded details.");
console.log("PASS: scoped authenticated owner can service exact carry-crate obligations while both checkout gates are off.");
console.log("PASS: owner records packing refund once without moving stock or money; transfer evidence cannot be reused.");
await go("docs/release-evidence/verify-packing-checkout-options.sql");
console.log("PASS: packing options default off and exclude unverified stock.");
await go("docs/release-evidence/verify-no-deposit-packing-tenders.sql");
const noDepositFixture=fs.readFileSync("docs/release-evidence/verify-no-deposit-packing-tenders.sql","utf8");
if(!noDepositFixture.includes("private.save_scoped_no_deposit_packing(")||!/\nrollback;\s*$/.test(noDepositFixture))
 throw new Error("Unexpected no-deposit packing fixture");
await db.exec(noDepositFixture.replace(/(?<!\x27)private\.save_scoped_no_deposit_packing\(/g,"public.owner_save_no_deposit_packing_checkout("));
console.log("PASS: public packing write candidates preserve mixed tender, old balance, and separate ordinary and packing deposits.");
console.log("PASS: no-deposit carry crate preserves mixed tenders and prior balance.");
await go("docs/release-evidence/candidate-review-scoped-packing.sql");
await go("docs/release-evidence/verify-review-scoped-packing.sql");
await go("docs/release-evidence/candidate-owner-review-packing-checkout.sql");
await go("docs/release-evidence/verify-owner-review-packing-checkout.sql");
console.log("PASS: authenticated packing options and quotes stay scoped; exact packing recovery survives pause without writes.");
console.log("PASS: packing review quotes actual crate-only terms or zero without writing a sale.");
await go("supabase/tests/business-browser/install_disposable_packing_review.sql");
await go("supabase/tests/business-browser/verify_disposable_packing_review.sql");
console.log("PASS: armed synthetic actor can review and recover with no other client privileges.");
await go("supabase/tests/business-browser/install_disposable_packing_save.sql");
await go("supabase/tests/business-browser/verify_disposable_packing_save_acl.sql");
console.log("PASS: disposable carry-crate save blocks unrelated role access.");
await go("docs/release-evidence/candidate-packing-service-write-scope.sql");
await go("docs/release-evidence/candidate-packing-service-request-status.sql");
await go("docs/release-evidence/verify-packing-service-write-scope.sql");
console.log("PASS: registered return and refund writes are guarded independently; saved state remains readable on pause.");
} finally {await db.close();}

await import("./test-owner-packing-account-window.mjs");
