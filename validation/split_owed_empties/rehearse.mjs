import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db=await PGlite.create();
const id=n=>"10000000-0000-4000-9000-"+String(n).padStart(12,"0");
const [owner,foreign,depot,customer,request,failed,closed]=Array.from({length:7},(_,i)=>id(i+1));
const read=(path)=>readFileSync(new URL(path,import.meta.url),"utf8");
await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role;
  create schema auth;
  create schema private;
  grant usage on schema auth to anon,authenticated;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('test.actor',true),'')::uuid
  $$;
  create table private.ready (depot uuid primary key, actor uuid, enabled boolean);
  insert into private.ready values ('${depot}','${owner}',true);
  create function private.full_checkout_pilot_allowed(p_business_id uuid) returns boolean
    language sql stable set search_path='' as $$
      select exists(select 1 from private.ready where depot=p_business_id and actor=auth.uid() and enabled)
    $$;
  create function private.lock_empties_settlement_checkout_pilot(p_business_id uuid) returns boolean
    language plpgsql set search_path='' as $$
      begin
        perform 1 from private.ready where depot=p_business_id and actor=auth.uid() and enabled for share;
        return found;
      end
    $$;
  create function public.owner_empties_settlement_available(p_business_id uuid) returns boolean
    language sql stable security definer set search_path='' as $$
      select private.full_checkout_pilot_allowed(p_business_id)
    $$;
  create table private.owe_empties_checkout_attempts (
    tx bigint primary key,business_id uuid,request_id uuid,customer_id uuid,actor_id uuid);
  create table private.tenant_split_sale_attempts (
    transaction_id bigint primary key,business_id uuid,request_id uuid,actor_id uuid,tenders jsonb);
  create table public.sales (
    id uuid not null default gen_random_uuid(),depot uuid,rid uuid,customer uuid,d date,
    paid integer, payload jsonb,primary key(depot,rid));
  create table public.sale_tender_legs (sale_id uuid not null,method text,amount integer);
  create function public.fixture_deferred_trigger() returns trigger language plpgsql as $$ begin return null; end $$;
  create constraint trigger sale_tender_complete_on_leg after insert on public.sale_tender_legs
    deferrable for each row execute function public.fixture_deferred_trigger();
  create constraint trigger sale_tender_complete_on_mixed_sale after insert on public.sales
    deferrable for each row execute function public.fixture_deferred_trigger();
  create function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
    returns jsonb language plpgsql as $$begin raise exception 'Deposit is outside this fixture'; end$$;

  -- Fixture for the shared base writer: records every input in a frozen receipt,
  -- enforces the two context rows and mirrors its existing request lock/check.
  -- This is not a substitute for a rehearsal against the actual live baseline.
  create function private.save_business_sale_v2(
    depot_id uuid,request_id uuid,customer_id uuid,sale_date date,sale_paid numeric,payment_method text,
    lines jsonb,returned_crates jsonb,returned_bottles jsonb
  ) returns jsonb language plpgsql as $$
  declare split jsonb; payload jsonb; saved public.sales%rowtype;
  begin
    if not private.full_checkout_pilot_allowed(depot_id)
      or not exists (select 1 from private.owe_empties_checkout_attempts a where a.tx=txid_current()
        and (a.business_id,a.request_id,a.customer_id,a.actor_id)=(depot_id,save_business_sale_v2.request_id,save_business_sale_v2.customer_id,auth.uid()))
      or payment_method<>'mixed' or lines->0->>'requiresEmpties' is distinct from 'true'
    then raise exception 'Authoritative sale boundary rejected the inputs' using errcode='22023'; end if;
    select t.tenders into strict split from private.tenant_split_sale_attempts t
      where t.transaction_id=txid_current() and t.business_id=depot_id
      and t.request_id=save_business_sale_v2.request_id and t.actor_id=auth.uid();
    payload=jsonb_build_object('splitTenders',split,'emptySettlement','owe-this-sale','lines',lines,
      'returnedCrates',returned_crates,'returnedBottles',returned_bottles);
    perform pg_advisory_xact_lock(hashtextextended(depot_id::text||':'||save_business_sale_v2.request_id::text,0));
    select * into saved from public.sales where depot=depot_id and rid=save_business_sale_v2.request_id;
    if found then
      if (saved.customer,saved.d,saved.paid,saved.payload) is distinct from (customer_id,sale_date,sale_paid::integer,payload)
      then raise exception 'Request payload changed' using errcode='40001'; end if;
    else
      insert into public.sales(depot,rid,customer,d,paid,payload)
        values(depot_id,save_business_sale_v2.request_id,customer_id,sale_date,sale_paid,payload) returning * into saved;
      insert into public.sale_tender_legs
        select saved.id,x->>'method',(x->>'amount')::integer from jsonb_array_elements(split) x;
    end if;
    return jsonb_build_object('id',saved.id,'requestId',saved.rid,'paid',saved.paid);
  end $$;
`);
const reference=read("../../docs/release-evidence/candidate-tenant-split-checkout.sql");
await db.exec(reference.slice(reference.indexOf("create function public.save_business_split_sale("),reference.lastIndexOf("commit;")));
await db.exec(read("candidate.sql"));
async function as(actor,role="authenticated") {
  await db.exec("reset role");
  await db.query("select set_config('test.actor',$1,false)",[actor]);
  await db.exec("set role "+role);
}
const mixed=[{method:"cash",amount:3000},{method:"transfer",amount:5000}];
const capability=async()=> (await db.query("select public.owner_split_owed_empties_available($1) as ready",[depot])).rows[0].ready;
const save=async (req=request,legs=mixed,requiresEmpties=true)=>
  (await db.query("select public.save_business_split_sale_with_empties_owed($1,$2,$3,'2026-01-01',8000,$4,$5,$6,$7) as receipt",
    [depot,req,customer,JSON.stringify([{requiresEmpties}]),"[]","[]",JSON.stringify(legs)])).rows[0].receipt;

await as(owner);
assert.equal(await capability(),true);
const first=await save();
assert.equal(first.paid,8000);
assert.deepEqual(first.tenders,mixed);
assert.deepEqual(await save(request,[...mixed].reverse()),first);
await assert.rejects(save(request,[{method:"cash",amount:4000},{method:"transfer",amount:4000}]),{code:"40001"});
await assert.rejects(save(failed,[{method:"cash",amount:4000},{method:"transfer",amount:3999}]),{code:"22023"});
await assert.rejects(save(failed,mixed,false),{code:"22023"});
await as(foreign);
assert.equal(await capability(),false);
await assert.rejects(save(),{code:"42501"});
await as("", "anon");
await assert.rejects(save(),{code:"42501"});
await db.exec("reset role; update private.ready set enabled=false;");
await as(owner);
assert.equal(await capability(),false);
await assert.rejects(save(closed),{code:"42501"});
await db.exec("reset role");
assert.deepEqual((await db.query(`select (select count(*)::int from public.sales) as sales,
  (select count(*)::int from public.sale_tender_legs) as legs,
  (select count(*)::int from private.owe_empties_checkout_attempts) as owe_attempts,
  (select count(*)::int from private.tenant_split_sale_attempts) as split_attempts`)).rows[0],
  {sales:1,legs:2,owe_attempts:0,split_attempts:0});
console.log("PASS: reference split writer composes with the owe-empties lease, saves once, and rejects changed replay, invalid payment, no shortage, foreign owner, anonymous and disabled access.");
await db.close();
