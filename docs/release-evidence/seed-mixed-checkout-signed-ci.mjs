/**
 * Install the same synthetic writer and scoped fixtures used in the local
 * replay, but on the temporary Supabase instance for a signed browser test.
 * No URL, command-line options, or credentials from callers are accepted.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
assert.equal(process.argv.length,2);
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
assert.equal(process.env.DEPOTFLOW_MIXED_CHECKOUT_E2E,"I_VERIFY_MIXED_SYNTHETIC_WRITES_ONLY");
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.DB_URL,db);

const read=(path)=>readFileSync(path,"utf8");
const sql=(source)=>execFileSync("psql",[db,"-X","-At","-v","ON_ERROR_STOP=1"],{
  input:source,encoding:"utf8",
});
assert.equal(sql("select current_setting('server_version_num')::int/10000;").trim(),"17");
assert.equal(sql("select count(*) from private.businesses;").trim(),"0","Use an untouched synthetic database.");
const files=[
  "exact-checkout-kobo-quote","exact-sale-line-precision","exact-receipt-rounding",
  "tenant-exact-sale-writer","exact-checkout-pilot-capability","exact-per-line-cutover",
];
for (const name of files) sql(read(`docs/release-evidence/candidate-${name}.sql`));

const anchor="create function pg_temp.checkout_fixture_sale";
const full=read("supabase/tests/business-browser/verify_checkout_recovery_release.sql");
assert.equal(full.split(anchor).length,2);
sql(full.split(anchor)[0]+"\ncommit;");
sql(read("docs/release-evidence/candidate-mixed-mode-stock-preflight.sql"));
const depot="a7300000-0000-4000-9000-000000000001";
const rpcFence=`or current_setting('depotflow.mixed_sale_rehearsal',true) is distinct from 'disposable-writer-fit-v1'
       or p_business_id::text is distinct from current_setting('depotflow.mixed_sale_rehearsal_depot',true)`;
const rehearsal=read("docs/release-evidence/rehearse-mixed-mode-existing-checkout.sql");
// Replace only the local replay's session flag with the fixed synthetic
// depot. The disposable server's REST sessions have no such flags, and
// its managed Postgres role may not set configuration on a function.
// The common writer's membership, price, and stock gates remain unchanged.
assert.equal(rehearsal.split(rpcFence).length,2);
const signedRehearsal=rehearsal.replace(rpcFence,
  `or p_business_id is distinct from '${depot}'::uuid`);
sql(`
  select set_config('depotflow.mixed_sale_rehearsal','disposable-writer-fit-v1',false);
  ${signedRehearsal}
`);
sql(`
  update private.business_sales_gate set enabled=true,pilot_business_id='${depot}' where singleton;
  update private.exact_checkout_gate set enabled=true,business_id='${depot}',price_version='exact-naira10-per-line-v4' where singleton;
  update private.business_selection_gate set enabled=true where singleton;
  notify pgrst, 'reload schema';
`);
assert.equal(sql(`select count(*) from public.sales where business_id='${depot}';`).trim(),"0");
console.log("PASS: seeded only the synthetic mixed checkout depot; no sales committed.");
