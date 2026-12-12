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
    create table public.customers(business_id uuid not null, id uuid primary key,
      empties_deposit_required boolean not null default false, unique(business_id,id));
    create table public.crate_types(business_id uuid not null, id uuid primary key, name text not null default 'Packing crate', unique(business_id,id));
    create table public.empty_crate_stock(business_id uuid not null, crate_type_id uuid not null,
      quantity integer not null check(quantity >= 0), primary key(business_id,crate_type_id),
      foreign key(business_id,crate_type_id) references public.crate_types(business_id,id));
    create table public.sales(business_id uuid not null, id uuid primary key, customer_id uuid not null,
      request_id uuid, request_payload jsonb,
      unique(business_id,id), unique(business_id,request_id), foreign key(business_id,customer_id) references public.customers(business_id,id));
    create table public.sale_items(business_id uuid not null, sale_id uuid not null, total_bottles integer not null,
      whole_crates integer not null, bottles_per_crate integer not null,
      foreign key(business_id,sale_id) references public.sales(business_id,id));
    -- Stand-in for the existing authorized writer; dedicated hosted replay
    -- must use the real sale writer with its deployed guards before release.
    create function public.save_business_sale_v2(p_b uuid,p_r uuid,p_c uuid,p_d date,p_paid numeric,
      p_m text,p_l jsonb,p_rc jsonb,p_rb jsonb) returns jsonb language plpgsql as $fixture$
    declare v_id uuid; v_actual jsonb; v jsonb := jsonb_build_array(p_c,p_d,p_paid,p_m,p_l,p_rc,p_rb);
    begin
      select id,request_payload into v_id,v_actual from public.sales where business_id=p_b and request_id=p_r;
      if found then
        if v_actual is distinct from v then raise exception 'Changed original sale'; end if;
      else
        v_id:=gen_random_uuid();
        insert into public.sales(business_id,id,customer_id,request_id,request_payload) values(p_b,v_id,p_c,p_r,v);
        insert into public.sale_items select p_b,v_id,(e->>'total')::integer,(e->>'whole')::integer,(e->>'pack')::integer
          from jsonb_array_elements(p_l) e;
      end if;
      return jsonb_build_object('id',v_id);
    end $fixture$;
  `);
  await db.exec(await readFile(candidate, "utf8"));
  await db.query("insert into public.customers(business_id,id) values ($1,$2),($3,$4)", [a,c,b,d]);
  await db.query("insert into public.crate_types(business_id,id) values ($1,$2),($3,$4)", [a,t,b,u]);
  await db.query("insert into public.sales(business_id,id,customer_id) values ($1,$2,$3),($1,$4,$3),($5,$6,$7)", [a,s,c,v,b,w,d]);
  await db.query("insert into private.packing_bare_crate_stock values ($1,$2,3),($3,$4,9)", [a,t,b,u]);
  const issue = (args) => db.query("select * from private.issue_packing_crate($1,$2,$3,$4,$5,$6)",args);
  const intake = (args) => db.query("select * from private.return_packing_crate($1,$2,$3,$4,$5,$6)",args);
  const stock = async (business,crate) => (await db.query("select quantity from private.packing_bare_crate_stock where business_id=$1 and crate_type_id=$2",[business,crate])).rows[0].quantity;
  const initial = [a,s,c,t,2,1200];
  assert.equal((await issue(initial)).rows[0].issued, 2);
  assert.equal((await issue(initial)).rows[0].issued, 2);
  assert.equal(await stock(a,t),1);
  await assert.rejects(issue([a,s,c,t,1,1200]), /issue changed/);
  await assert.rejects(issue([a,v,c,u,1,0]), /Packing crate type is unavailable/);
  await assert.rejects(issue([a,v,c,t,2,0]), /Not enough verified bare crates/);
  await assert.rejects(issue([b,s,d,u,1,0]), /Packing sale not found/);
  const receipt = async (business, sale) => (await db.query("select private.packing_crates_for_receipt($1,$2) as items",[business,sale])).rows[0].items;
  const account = async (business, customer) => (await db.query("select private.packing_crates_for_account($1,$2) as account",[business,customer])).rows[0].account;
  const initialLoan = {saleId:s,crateTypeId:t,name:"Packing crate",quantityOwed:2,depositPerCrate:1200};
  assert.deepEqual(await account(a,c),{outstandingCrates:2,loans:[initialLoan]});
  assert.deepEqual(await account(b,c),{outstandingCrates:0,loans:[]});
  assert.deepEqual(await account(a,d),{outstandingCrates:0,loans:[]});
  const initialReceipt = [{crateTypeId:t,name:"Packing crate",quantity:2,depositPerCrate:1200,depositTotal:2400}];
  assert.deepEqual(await receipt(a,s),initialReceipt);
  assert.deepEqual(await receipt(b,s),[]);
  assert.deepEqual(await receipt(a,v),[]);
  await db.query("update public.crate_types set name='Renamed' where business_id=$1 and id=$2",[a,t]);
  assert.deepEqual(await receipt(a,s),initialReceipt);
  const partial = [a,r,s,c,t,1];
  const first = (await intake(partial)).rows[0];
  assert.equal(first.refund_eligible,1200);
  assert.deepEqual((await intake(partial)).rows[0],first);
  assert.deepEqual(await account(a,c),{outstandingCrates:1,loans:[{...initialLoan,quantityOwed:1}]});
  await assert.rejects(intake([a,r,s,c,t,2]), /return changed/);
  assert.equal(await stock(a,t),2);
  await assert.rejects(intake([b,n,s,d,u,1]), /Packing loan not found/);
  await assert.rejects(intake([a,n,s,d,t,1]), /Packing loan not found/);
  await intake([a,n,s,c,t,1]);
  assert.deepEqual(await account(a,c),{outstandingCrates:0,loans:[]});
  assert.deepEqual(await receipt(a,s),initialReceipt);
  await assert.rejects(intake([a,z,s,c,t,1]), /still owed/);
  assert.equal(await stock(a,t),3);
  await issue([a,v,c,t,1,0]);
  assert.deepEqual(await receipt(a,v),[{crateTypeId:t,name:"Renamed",quantity:1,depositPerCrate:0,depositTotal:0}]);
  assert.deepEqual(await account(a,c),{outstandingCrates:1,loans:[{saleId:v,crateTypeId:t,name:"Renamed",quantityOwed:1,depositPerCrate:0}]});
  assert.equal((await intake([a,z,v,c,t,1])).rows[0].refund_eligible,0);
  assert.deepEqual(await account(a,c),{outstandingCrates:0,loans:[]});
  assert.equal(await stock(a,t),3);
  assert.equal(await stock(b,u),9);
  await db.exec("begin");
  await issue([b,w,d,u,1,0]);
  assert.equal(await stock(b,u),8);
  await db.exec("rollback");
  assert.equal(await stock(b,u),9);
  assert.equal((await db.query("select count(*)::int as total from private.packing_crate_loans where business_id=$1",[b])).rows[0].total,0);
  await db.query("insert into public.empty_crate_stock values ($1,$2,1),($3,$4,1)",[a,t,b,u]);
  const exact = async (business,crate) => (await db.query("select quantity from public.empty_crate_stock where business_id=$1 and crate_type_id=$2",[business,crate])).rows[0].quantity;
  const classify = (args) => db.query("select * from private.reclassify_packing_bare_crates($1,$2,$3,$4,$5)",args);
  const spend = (business,crate) => db.query("update public.empty_crate_stock set quantity=quantity-1 where business_id=$1 and crate_type_id=$2 and quantity>=1 returning quantity",[business,crate]);
  const review = [a,id(41),t,1,1];
  const saved = (await classify(review)).rows[0];
  assert.equal(await exact(a,t),0);
  assert.equal(await stock(a,t),4);
  assert.equal((await spend(a,t)).rows.length,0);
  assert.deepEqual((await classify(review)).rows[0],saved);
  assert.equal(await stock(a,t),4);
  await assert.rejects(classify([a,id(41),u,1,1]),/already used/);
  await assert.rejects(classify([b,id(43),t,1,1]),/Exact crate stock changed/);
  // Purchase wins the opposite ordering: old review cannot open a second bucket.
  assert.equal((await spend(b,u)).rows[0].quantity,0);
  await assert.rejects(classify([b,id(42),u,1,1]),/Exact crate stock changed/);
  assert.equal(await stock(b,u),9);
  assert.equal(await exact(b,u),0);
  const combined = (request, lines, selection) => db.query(
    "select private.save_named_sale_with_no_deposit_packing($1,$2,$3,'2026-12-12',6000,'cash',$4,'[]','[]',$5) as receipt",
    [a,request,c,JSON.stringify(lines),JSON.stringify(selection)]);
  const names = [{crateTypeId:t,quantity:1}];
  const mix = [{total:6,whole:0,pack:12},{total:6,whole:0,pack:12},{total:6,whole:0,pack:12}];
  const posted = (await combined(id(71),mix,names)).rows[0].receipt;
  assert.equal(posted.packing[0].quantity,1);
  assert.equal(await stock(a,t),3);
  assert.equal((await account(a,c)).outstandingCrates,1);
  assert.deepEqual((await combined(id(71),mix,names)).rows[0].receipt,posted);
  assert.equal(await stock(a,t),3);
  await assert.rejects(combined(id(71),mix,[{crateTypeId:t,quantity:2}]), /Packing details changed/);
  await assert.rejects(combined(id(71),[{total:12,whole:0,pack:12}],names), /Changed original sale/);
  await assert.rejects(combined(id(72),mix,[{crateTypeId:t,quantity:4}]), /Not enough verified bare crates/);
  await assert.rejects(combined(id(73),[{total:12,whole:1,pack:12}],names), /only for uncrated drinks/);
  const count = (await db.query("select count(*)::int as n from public.sales where request_id in ($1,$2)",[id(72),id(73)])).rows[0].n;
  assert.equal(count,0,"A rejected packing issue cannot leave a drinks sale behind");
  assert.equal(await stock(a,t),3);
  await db.query("select public.save_business_sale_v2($1,$2,$3,'2026-12-12',6000,'cash',$4,'[]','[]')",[a,id(74),c,JSON.stringify(mix)]);
  await assert.rejects(combined(id(74),mix,names), /Cannot add packing crates to a posted sale/);
  const secondType = id(95);
  await db.query("insert into public.crate_types(business_id,id) values ($1,$2)", [a,secondType]);
  await db.query("insert into private.packing_bare_crate_stock values ($1,$2,1)", [a,secondType]);
  const twoTypes = [{crateTypeId:secondType,quantity:2}, ...names];
  assert.ok(t < secondType, "First deduction must happen before the insufficient second type");
  await assert.rejects(combined(id(75),mix,twoTypes), /Not enough verified bare crates/);
  assert.equal(await stock(a,t),3, "Failure on the second crate restores the first deduction");
  assert.equal(await stock(a,secondType),1);
  assert.equal((await account(a,c)).outstandingCrates,1, "No loan from a failed sale remains");
  assert.equal((await db.query("select id from public.sales where request_id=$1",[id(75)])).rows.length,0);
  const corrected = [{crateTypeId:secondType,quantity:1}, ...names];
  const correctedReceipt = (await combined(id(75),mix,corrected)).rows[0].receipt;
  assert.deepEqual((await combined(id(75),mix,[...corrected].reverse())).rows[0].receipt,correctedReceipt);
  assert.equal(await stock(a,t),2);
  assert.equal(await stock(a,secondType),0);
  await db.query("update public.customers set empties_deposit_required=true where business_id=$1 and id=$2",[a,c]);
  await assert.rejects(combined(id(76),mix,names),/Customer requires a packing crate deposit/);
  assert.equal((await db.query("select id from public.sales where request_id=$1",[id(76)])).rows.length,0);
  assert.equal(await stock(a,t),2,"A required deposit cannot be bypassed or change stock");
  assert.deepEqual((await combined(id(75),mix,corrected)).rows[0].receipt,correctedReceipt);
  assert.equal(await stock(a,t),2,"A change in customer terms cannot rewrite a posted sale");
  const grants = await db.query(`select role, has_table_privilege(role,'private.packing_crate_loans','select') as can_read,
    has_function_privilege(role, 'private.issue_packing_crate(uuid,uuid,uuid,uuid,integer,integer)','execute') as can_issue,
    has_function_privilege(role, 'private.return_packing_crate(uuid,uuid,uuid,uuid,uuid,integer)','execute') as can_return,
    has_function_privilege(role, 'private.reclassify_packing_bare_crates(uuid,uuid,uuid,integer,integer)','execute') as can_reclassify,
    has_function_privilege(role, 'private.packing_crates_for_receipt(uuid,uuid)','execute') as can_read_receipt,
    has_function_privilege(role, 'private.packing_crates_for_account(uuid,uuid)','execute') as can_read_account,
    has_function_privilege(role, 'private.save_named_sale_with_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb)','execute') as can_pack_sale
    from (values ('anon'), ('authenticated'), ('service_role')) as roles(role)`);
  assert.ok(grants.rows.every(x=>!x.can_read&&!x.can_issue&&!x.can_return&&!x.can_reclassify&&!x.can_read_receipt&&!x.can_read_account&&!x.can_pack_sale));
  console.log("Packing ledger: exact stock, no/paid deposits, partial return, retries, rollback, depot isolation, no double counting, atomic sale and packing replay, scoped outstanding crates, and private access passed.");
} finally { await db.close(); }
