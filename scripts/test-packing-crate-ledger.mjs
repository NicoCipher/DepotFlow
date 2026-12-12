import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Disposable schema fixture. Never accepts a database URL or connects to a depot.
const db = new PGlite();
const id = (n) => "a7300000-0000-4000-9000-" + String(n).padStart(12, "0");
const [a,b,c,d,t,u,s,v,w,r,n,z] = Array.from({length:12}, (_, i)=>id(i+1));
const candidate = new URL("../docs/release-evidence/candidate-packing-crate-ledger.sql", import.meta.url);
try {
  await db.exec(`
    create schema private;
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.customers(business_id uuid not null, id uuid primary key, unique(business_id,id));
    create table public.crate_types(business_id uuid not null, id uuid primary key, unique(business_id,id));
    create table public.sales(business_id uuid not null, id uuid primary key, customer_id uuid not null,
      unique(business_id,id), foreign key(business_id,customer_id) references public.customers(business_id,id));
  `);
  await db.exec(await readFile(candidate, "utf8"));
  await db.query("insert into public.customers values ($1,$2),($3,$4)", [a,c,b,d]);
  await db.query("insert into public.crate_types values ($1,$2),($3,$4)", [a,t,b,u]);
  await db.query("insert into public.sales values ($1,$2,$3),($1,$4,$3),($5,$6,$7)", [a,s,c,v,b,w,d]);
  await db.query("insert into private.packing_bare_crate_stock values ($1,$2,3),($3,$4,9)", [a,t,b,u]);
  const issue = (args) => db.query("select * from private.issue_packing_crate($1,$2,$3,$4,$5,$6)",args);
  const intake = (args) => db.query("select * from private.return_packing_crate($1,$2,$3,$4,$5,$6)",args);
  const stock = async (business,crate) => (await db.query("select quantity from private.packing_bare_crate_stock where business_id=$1 and crate_type_id=$2",[business,crate])).rows[0].quantity;
  const initial = [a,s,c,t,2,1200];
  assert.equal((await issue(initial)).rows[0].issued, 2);
  assert.equal((await issue(initial)).rows[0].issued, 2);
  assert.equal(await stock(a,t),1);
  await assert.rejects(issue([a,s,c,t,1,1200]), /issue changed/);
  await assert.rejects(issue([a,v,c,u,1,0]), /Not enough verified bare crates/);
  await assert.rejects(issue([a,v,c,t,2,0]), /Not enough verified bare crates/);
  await assert.rejects(issue([b,s,d,u,1,0]), /Packing sale not found/);
  const partial = [a,r,s,c,t,1];
  const first = (await intake(partial)).rows[0];
  assert.equal(first.refund_eligible,1200);
  assert.deepEqual((await intake(partial)).rows[0],first);
  await assert.rejects(intake([a,r,s,c,t,2]), /return changed/);
  assert.equal(await stock(a,t),2);
  await assert.rejects(intake([b,n,s,d,u,1]), /Packing loan not found/);
  await assert.rejects(intake([a,n,s,d,t,1]), /Packing loan not found/);
  await intake([a,n,s,c,t,1]);
  await assert.rejects(intake([a,z,s,c,t,1]), /still owed/);
  assert.equal(await stock(a,t),3);
  await issue([a,v,c,t,1,0]);
  assert.equal((await intake([a,z,v,c,t,1])).rows[0].refund_eligible,0);
  assert.equal(await stock(a,t),3);
  assert.equal(await stock(b,u),9);
  await db.exec("begin");
  await issue([b,w,d,u,1,0]);
  assert.equal(await stock(b,u),8);
  await db.exec("rollback");
  assert.equal(await stock(b,u),9);
  assert.equal((await db.query("select count(*)::int as total from private.packing_crate_loans where business_id=$1",[b])).rows[0].total,0);
  const grants = await db.query(`select role, has_table_privilege(role,'private.packing_crate_loans','select') as can_read,
    has_function_privilege(role, 'private.issue_packing_crate(uuid,uuid,uuid,uuid,integer,integer)','execute') as can_issue,
    has_function_privilege(role, 'private.return_packing_crate(uuid,uuid,uuid,uuid,uuid,integer)','execute') as can_return
    from (values ('anon'), ('authenticated'), ('service_role')) as roles(role)`);
  assert.ok(grants.rows.every(x=>!x.can_read&&!x.can_issue&&!x.can_return));
  console.log("Packing ledger: exact stock, no/paid deposits, partial return, retries, rollback, depot isolation and private access passed.");
} finally { await db.close(); }
