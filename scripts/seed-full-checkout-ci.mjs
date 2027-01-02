// In-process disposable PostgreSQL; never accepts a connection string.
import fs from "node:fs";
import pg from "pg";
import { verifyMixedPreviousBalanceNative } from "../validation/mixed-previous-balance/native-case.mjs";
const expectedDb = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if(process.env.GITHUB_ACTIONS!=="true" || process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" || process.env.DB_URL!==expectedDb)
 throw new Error("Refusing to seed anything except the disposable GitHub Actions service");
const opts={connectionString:expectedDb};
const connect=async(name)=>{const c=new pg.Client({...opts,application_name:name});await c.connect();return c;};
const db=await connect("replay");
db.exec=sql=>db.query(sql);
db.close=()=>db.end();
const go=async(file)=>{
  try {await db.exec(fs.readFileSync(file,"utf8"))}
  catch(e){console.error(file,e.message,e.code,e.detail,e.where,e.hint);throw new Error("Replay failed");}
};
try {
for(const file of ["candidate-confirm-saved-opening-crates.sql","candidate-invited-depot-setup.sql","candidate-owner-starting-stock.sql"]) await go("docs/release-evidence/"+file);
await go("docs/release-evidence/candidate-post-on-hand-opening-stock.sql");
await go("docs/release-evidence/candidate-owner-empty-return-handoff.sql");
await go("docs/release-evidence/candidate-reconcile-verified-bare-crates.sql");
await go("docs/release-evidence/candidate-depot-deposit-terms.sql");
await go("docs/release-evidence/candidate-owner-deposit-price-settings.sql");
// The opening handoff fixture is already exercised separately on PostgreSQL.
 // Its test bootstrap alters the Auth table, which the Supabase platform owns.
 // This lane installs the same candidate and tests the real checkout API
 // against data seeded without changing Auth table ownership or grants.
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
await go("docs/release-evidence/candidate-owner-pilot-handoff.sql");
await go("docs/release-evidence/candidate-original-checkout-access.sql");
await db.exec(`begin;
do $access_test$
declare
  target constant uuid:='a7300000-0000-4000-9000-000000000001';
  unrelated constant uuid:='a7300000-0000-4000-9000-000000000002';
  owner_id constant uuid:='a7300000-0000-4000-8000-000000000002';
  outsider_id constant uuid:='a7300000-0000-4000-8000-000000000003';
begin
  if has_function_privilege('anon','public.depot_original_checkout_access(uuid)','execute')
     or not has_function_privilege('authenticated','public.depot_original_checkout_access(uuid)','execute')
  then raise exception 'Original checkout access function has unexpected privileges'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  update private.full_checkout_pilot set business_id=null,enabled=false where singleton;
  if public.depot_original_checkout_access(target) is distinct from 'not_selected'
  then raise exception 'An unselected depot exposed original checkout'; end if;
  update private.full_checkout_pilot set business_id=target where singleton;
  if public.depot_original_checkout_access(target) is distinct from 'paused'
  then raise exception 'Selected stopped depot did not preserve recovery'; end if;
  update private.full_checkout_pilot set enabled=true where singleton;
  if public.depot_original_checkout_access(target) is distinct from 'ready'
  then raise exception 'Scoped owner could not open original checkout'; end if;
  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if public.depot_original_checkout_access(target) is distinct from 'not_selected'
     or public.depot_original_checkout_access(unrelated) is distinct from 'not_selected'
  then raise exception 'Unrelated depot or owner saw original checkout'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  update private.business_sales_gate set enabled=true where singleton;
  if public.depot_original_checkout_access(target) is distinct from 'paused'
  then raise exception 'Turning on a broad gate did not stop scoped checkout'; end if;
end
$access_test$;
rollback;`);
console.log("PASS: original route default off, selected active owner only, paused recovery, wrong owner denied, broad gate fails closed.");

await go("docs/release-evidence/candidate-walk-in-sale.sql");
await go("docs/release-evidence/candidate-additional-depot-checkout.sql");
await go("supabase/tests/business-browser/verify_additional_depot_walk_in.sql");
await go("docs/release-evidence/candidate-walk-in-customer-link.sql");
await verifyMixedPreviousBalanceNative(db,process.env);
await go("docs/release-evidence/candidate-pilot-money-brought-forward.sql");
await go("docs/release-evidence/candidate-scoped-pilot-stock-receiving.sql");
await go("supabase/migrations/20261210133000_stock_deliveries_with_cost.sql");
await db.query("update private.business_customer_opening_gate set enabled=true where singleton");
await db.query("update private.business_customer_registration_gate set enabled=true where singleton");
console.log("Checkout candidates installed; pilot remains paused until the browser rehearsal explicitly enables the synthetic depot.");
} finally {await db.close();}
