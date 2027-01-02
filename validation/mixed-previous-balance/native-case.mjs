import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The existing signed Supabase seed calls this before real GoTrue IDs are
// remapped. All fixture SQL, including the installation, is rolled back.
// This is not a migration or production setup script.
export async function verifyMixedPreviousBalanceNative(db,env) {
  if(env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
     env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres")
    throw new Error("Mixed previous-balance native proof requires the disposable seed.");
  const read=path=>readFileSync(new URL("../../"+path,import.meta.url),"utf8");
  const staged=path=>read(path).replace(/^begin;$/gm,"").replace(/^commit;\s*$/gm,"").replace(/^rollback;\s*$/gm,"");
  const apply=path=>db.exec(staged(path));
  await db.exec("begin;");
  try {
    for(const file of ["candidate-optional-deposit.sql","candidate-owe-empties-for-sale.sql","candidate-gate-empties-settlement.sql"])
      await apply("validation/empties-settlement/"+file);
    for(const name of ["exact-checkout-kobo-quote","exact-sale-line-precision","exact-receipt-rounding",
      "tenant-exact-sale-writer","exact-checkout-pilot-capability","exact-per-line-cutover"])
      await apply("docs/release-evidence/candidate-"+name+".sql");
    const order=staged("docs/release-evidence/candidate-walk-in-exact-price-order.sql");
    const hostedOrderPin="md5(definition) <> '7eeb668215654efe39ce1d8e012c49a6' or";
    assert.equal(order.split(hostedOrderPin).length,2);
    assert.match(order,/\(length\(definition\)-length\(replace\(definition,prior,''\)\)\)\/length\(prior\) <> 1/);
    const exactOrder=async()=>{
      const result=await db.query(`select json_build_array(
        strpos(definition, 'v_total := trim_scale((v_exact_charge->>''totalKobo'')::numeric / 100);'),
        strpos(definition, 'if p_customer_id is null and (not private.matches_walk_in_sale'),
        strpos(definition, 'p_paid<>v_total or v_total<=0 or v_has_shortage or v_deposit.transaction_id is not null')) as positions
        from (select pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure) definition) x`);
      return result.rows[0].positions;
    };
    const before=await exactOrder();
    assert.ok(before[0]>before[1]&&before[1]>0&&before[2]>before[1]);
    // Same structural fixture-only repair as the existing signed suite.
    await db.exec(order.replace(hostedOrderPin,""));
    const repaired=await exactOrder();
    assert.ok(repaired[0]>0&&repaired[1]>repaired[0]&&repaired[2]>repaired[1]);
    await apply("docs/release-evidence/candidate-exact-five-naira-cutover.sql");
    const v5=await exactOrder();
    assert.ok(v5[0]>0&&v5[1]>v5[0]&&v5[2]>v5[1]);
    const agreement=staged("validation/deposit-agreement/candidate-composed-deposit-agreement.sql");
    const productionPin="8e600a9922eed9239e7659c47b31a41b";
    assert.equal(agreement.split(productionPin).length,2);
    // Fixed reviewed disposable v5 definition, not a runtime replacement.
    await db.exec(agreement.replace(productionPin,"89bd6b9772a42aba17560f869295a2cd"));
    await apply("docs/release-evidence/candidate-tenant-mixed-previous-balance-exact.sql");
    // This file contains its own savepoints and asserts real rollback,
    // authorization, both receipt tokens and the exact frozen allocations.
    await db.exec(read("supabase/tests/business-browser/verify_tenant_mixed_previous_balance_exact.sql"));
    console.log("PASS: native exact mixed previous balance, stale PT409, required custom deposit, both receipt tokens, authorization and rollback.");
  } finally {
    await db.exec("rollback;");
  }
  const result=await db.query("select to_regprocedure('public.can_use_checkout_mixed_previous_balance(uuid)') is null as absent");
  assert.equal(result.rows[0].absent,true,"The pre-remap candidate must not survive the rollback.");
}
