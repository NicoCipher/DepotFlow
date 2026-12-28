import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db=await PGlite.create();
const id=n=>"10000000-0000-4000-9000-"+String(n).padStart(12,"0");
const [owner,outsider,depot,customer,retryId,failedId,ordinaryId,foreignDepot,foreignCustomer]=Array.from({length:9},(_,i)=>id(i+1));
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const json=JSON.stringify;

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.actor',true),'')::uuid
    $$;
    create table private.owner_scope(depot uuid primary key,owner_id uuid,customer_id uuid);
    insert into private.owner_scope values ('${depot}','${owner}','${customer}'),
      ('${foreignDepot}','${outsider}','${foreignCustomer}');
    create function private.business_sale_write_allowed(d uuid,a uuid) returns boolean language sql stable set search_path='' as $$
      select exists(select 1 from private.owner_scope where depot=d and owner_id=a)
    $$;
    create function private.full_checkout_pilot_allowed(d uuid) returns boolean language sql stable set search_path='' as $$
      select private.business_sale_write_allowed(d,auth.uid())
    $$;
    create function private.lock_empties_settlement_checkout_pilot(d uuid) returns boolean language sql stable set search_path='' as $$
      select private.full_checkout_pilot_allowed(d)
    $$;
    create function public.owner_empties_settlement_available(d uuid) returns boolean language sql stable set search_path='' as $$
      select private.full_checkout_pilot_allowed(d)
    $$;
    create table private.owe_empties_checkout_attempts(
      tx bigint primary key,business_id uuid,request_id uuid,customer_id uuid,actor_id uuid);
    create table private.tenant_split_sale_attempts(
      transaction_id bigint primary key,business_id uuid,request_id uuid,actor_id uuid,tenders jsonb);
    create table public.sales(
      id uuid primary key default gen_random_uuid(),business_id uuid,request_id uuid,
      customer_id uuid,business_date date,paid_amount integer,total_amount integer,request_payload jsonb,receipt_status text default 'valid',
      unique (business_id,request_id)
    );
    create table public.sale_tender_legs(sale_id uuid,method text,amount integer);
    create table public.sale_empty_crate_returns(sale_id uuid,business_id uuid,crate_type_id uuid,quantity integer);
    create table public.sale_empty_decisions(sale_id uuid,business_id uuid,kind text,decision text,returned_type text,quantity integer);
    create table public.crate_types(id uuid primary key,business_id uuid,name text,pocket_count integer,empty_family text,is_legacy boolean);
    create table public.empty_crate_stock(business_id uuid,crate_type_id uuid,quantity integer,primary key(business_id,crate_type_id));
    create table public.crate_obligations(customer_id uuid,crate_type_id uuid,crate_type text,quantity integer,business_id uuid,
      primary key(customer_id,crate_type_id));
    create function public.check_business_sale_request(d uuid,r uuid,do_close boolean) returns jsonb
      language plpgsql security definer set search_path='' as $$
    declare found_id uuid;
    begin
      if not private.full_checkout_pilot_allowed(d) or do_close then
        raise exception 'Unauthorized recovery' using errcode='42501';
      end if;
      select id into found_id from public.sales where business_id=d and request_id=r;
      return case when found_id is null then jsonb_build_object('status','unknown')
        else jsonb_build_object('status','saved','saleId',found_id) end;
    end $$;
    create function public.fixture_complete_split() returns trigger language plpgsql as $$ begin return null; end $$;
    create constraint trigger sale_tender_complete_on_leg after insert on public.sale_tender_legs
      deferrable for each row execute function public.fixture_complete_split();
    create constraint trigger sale_tender_complete_on_mixed_sale after insert on public.sales
      deferrable for each row execute function public.fixture_complete_split();
    create function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
      returns jsonb language plpgsql as $$begin raise exception 'Unexpected deposit in bare crate fixture'; end$$;

    -- Reference split/base sale seam. This is not the complete hosted schema.
    create function private.save_business_sale_v2(
      d uuid,r uuid,c uuid,bdate date,p numeric,m text,lines jsonb,returned_crates jsonb,returned_bottles jsonb
    ) returns jsonb language plpgsql as $$
    declare s public.sales%rowtype; mixed jsonb; payload jsonb; owes boolean; came_back jsonb; back_id uuid; back_qty integer; hold_qty integer;
    begin
      if not private.full_checkout_pilot_allowed(d)
        or not exists(select from private.owner_scope where depot=d and customer_id=c)
        or m<>'mixed' then raise exception 'Unauthorized sale' using errcode='42501'; end if;
      select a.tenders into strict mixed from private.tenant_split_sale_attempts a
        where (a.transaction_id,a.business_id,a.request_id,a.actor_id)=(txid_current(),d,r,auth.uid());
      select exists(select from private.owe_empties_checkout_attempts a
        where (a.tx,a.business_id,a.request_id,a.customer_id,a.actor_id)=(txid_current(),d,r,c,auth.uid())) into owes;
      payload=jsonb_build_object('splitTenders',mixed,'lines',lines,'returnedCrates',returned_crates,'returnedBottles',returned_bottles)
        ||case when owes then '{"emptySettlement":"owe-this-sale"}'::jsonb else '{}'::jsonb end;
      perform pg_advisory_xact_lock(hashtextextended(d::text||':'||r::text,0));
      select * into s from public.sales where business_id=d and request_id=r;
      if found then
        if (s.customer_id,s.business_date,s.paid_amount,s.request_payload) is distinct from (c,bdate,p::integer,payload)
        then raise exception 'Request changed' using errcode='40001'; end if;
      else
        insert into public.sales(business_id,request_id,customer_id,business_date,paid_amount,total_amount,request_payload)
          values(d,r,c,bdate,p,coalesce((lines->0->>'fixtureTotal')::int,p::int),payload) returning * into s;
        insert into public.sale_tender_legs select s.id,x->>'method',(x->>'amount')::integer from jsonb_array_elements(mixed) x;
        for came_back in select value from jsonb_array_elements(returned_crates) loop
          back_id:=(came_back->>'crateTypeId')::uuid;
          back_qty:=(came_back->>'quantity')::integer;
          hold_qty:=coalesce((came_back->>'held')::integer,0);
          insert into public.sale_empty_crate_returns values(s.id,d,back_id,back_qty);
          if hold_qty>0 then insert into public.sale_empty_decisions values(s.id,d,'crate','hold',back_id::text,hold_qty); end if;
          perform set_config('test.native_return',d::text||':'||back_id::text||':'||(back_qty-hold_qty)::text,true);
          update public.empty_crate_stock set quantity=quantity+back_qty-hold_qty where business_id=d and crate_type_id=back_id;
          perform set_config('test.native_return','',true);
        end loop;
      end if;
      return jsonb_build_object('id',s.id,'requestId',s.request_id,'paid',s.paid_amount);
    end $$;
  `);
  const base=read("../../docs/release-evidence/candidate-tenant-split-checkout.sql");
  await db.exec(base.slice(base.indexOf("create function public.save_business_split_sale("),base.lastIndexOf("commit;")));
  await db.exec(read("../split_owed_empties/candidate.sql"));
  await db.exec(read("atomic-candidate.sql"));
  await db.exec(read("owner-entry.sql"));
  assert.deepEqual((await db.query(`select
    has_function_privilege('authenticated','public.owner_save_checkout_split_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE') as owner_entry,
    has_function_privilege('anon','public.owner_save_checkout_split_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE') as anonymous_entry
  `)).rows[0],{owner_entry:true,anonymous_entry:false});

  const oldGuard=process.env.DEPOTFLOW_TEST_CAPTURED_GUARD;
  if (oldGuard) {
    const fixture=readFileSync(oldGuard,"utf8");
    const prefix="CREATE OR REPLACE FUNCTION private.is_exact_checkout_extra_crate_delta(";
    const start=fixture.indexOf(prefix);
    const end=fixture.indexOf("$function$;",fixture.indexOf("AS $function$",start)+13);
    assert.ok(start>=0 && end>start);
    await db.exec(`
      create table private.checkout_extra_crate_attempts (
        transaction_id bigint,business_id uuid,request_id uuid,customer_id uuid,actor_id uuid,
        crate_type_id uuid,stock_before int,owed_before int,pocket_count int,empty_family text);
      create table private.checkout_extra_crate_issues (
        sale_id uuid,business_id uuid,request_id uuid,customer_id uuid,crate_type_id uuid,
        stock_before int,owed_before int,pocket_count int,empty_family text);
    `);
    await db.exec(fixture.slice(start,end+"$function$;".length));
    await db.exec(read("narrow-guard-proof.sql"));
    await assert.rejects(db.exec(read("narrow-guard-proof.sql")),/differs from the known disposable baseline/);
    await db.exec("rollback");
  }
  const predicate=oldGuard?"is_exact_checkout_extra_crate_delta":"is_exact_checkout_bare_crate_delta";

  const four=[
    {crateTypeId:id(11),family:"IB",pocketCount:20,quantity:1,observedAvailable:5},
    {crateTypeId:id(12),family:"NB",pocketCount:12,quantity:1,observedAvailable:8},
    {crateTypeId:id(13),family:"Guinness",pocketCount:12,quantity:2,observedAvailable:5},
    {crateTypeId:id(14),family:"Guinness",pocketCount:24,quantity:1,observedAvailable:7},
  ];
  for (const [i,r] of four.entries()){
    await db.query("insert into public.crate_types values ($1,$2,$3,$4,$5,false)",
      [r.crateTypeId,depot,"Fixture crate "+i,r.pocketCount,r.family]);
    await db.query("insert into public.empty_crate_stock values($1,$2,$3)",[depot,r.crateTypeId,r.observedAvailable]);
  }
  await db.query("insert into public.crate_obligations values($1,$2,'Previously recorded label',3,$3)",
    [customer,four[0].crateTypeId,depot]);
  await db.exec(`
    create function private.synthetic_delta_guard() returns trigger language plpgsql as $$
    begin
      if tg_table_name='empty_crate_stock' then
        if current_setting('test.native_return',true)=new.business_id::text||':'||new.crate_type_id::text||':'||(new.quantity-old.quantity)::text
        then return new; end if;
        if old.business_id=new.business_id and old.crate_type_id=new.crate_type_id
          and private.${predicate}(tg_table_name,new.business_id,null,new.crate_type_id,old.quantity,new.quantity)
        then return new; end if;
      elsif tg_table_name='crate_obligations' then
        if (tg_op='INSERT' or (old.business_id=new.business_id and old.customer_id=new.customer_id
          and old.crate_type_id=new.crate_type_id and old.crate_type=new.crate_type))
          and private.${predicate}(tg_table_name,new.business_id,new.customer_id,new.crate_type_id,
            case when tg_op='INSERT' then 0 else old.quantity end,new.quantity)
        then return new; end if;
      end if;
      raise exception 'No exact audited crate delta' using errcode='42501';
    end $$;
    create trigger stock_guard before update on public.empty_crate_stock
      for each row execute function private.synthetic_delta_guard();
    create trigger owe_guard before insert or update on public.crate_obligations
      for each row execute function private.synthetic_delta_guard();
  `);
  const actor=async a=>db.query("select set_config('test.actor',$1,false)",[a]);
  await actor(owner);
  const legs=[{method:"cash",amount:3100},{method:"transfer",amount:5900}];
  const save=async(r=retryId,choices=four,mode=true,tenders=legs,fixtureTotal=9000,returns=[])=>
    (await db.query("select public.owner_save_checkout_split_with_bare_crates($1,$2,$3,'2026-01-01',9000,$4,$8,'[]',$5,$6,$7) as receipt",
      [depot,r,customer,json([{fixture:"drinks",fixtureTotal}]),json(tenders),json(choices),mode,json(returns)])).rows[0].receipt;
  const snapshot=async()=> (await db.query(`select
      (select json_agg(quantity order by crate_type_id) from public.empty_crate_stock) as stocks,
      (select json_agg(quantity order by crate_type_id) from public.crate_obligations) as debts,
      (select count(*)::int from public.sales) as sales,
      (select count(*)::int from public.sale_tender_legs) as tender_legs,
      (select count(*)::int from private.checkout_bare_crate_receipts) as receipts,
      (select count(*)::int from private.checkout_bare_crate_lines) as receipt_lines,
      (select count(*)::int from private.checkout_bare_crate_attempts) as attempts`)).rows[0];
  const recover=async(r=retryId)=>
    (await db.query("select public.owner_check_checkout_split_with_bare_crates($1,$2) as receipt",[depot,r])).rows[0].receipt;
  assert.deepEqual(await recover(),{status:"unknown"});
  const start=await snapshot();
  const stale=[...four.slice(0,3),{...four[3],observedAvailable:8}];
  await assert.rejects(save(failedId,stale),{code:"40001"});
  assert.deepEqual(await snapshot(),start,"Fourth crate failure rolls back the earlier crates, sale and both tenders");
  await assert.rejects(save(failedId,four,true,legs,9500),{code:"40001"});
  assert.deepEqual(await snapshot(),start,"A part-paid attempt does not save tender legs or crate movements");
  await actor(outsider);
  await assert.rejects(save(),{code:"42501"});
  assert.deepEqual(await snapshot(),start);
  await actor(owner);
  await assert.rejects(db.query("update public.empty_crate_stock set quantity=quantity-1 where crate_type_id=$1",[four[0].crateTypeId]),{code:"42501"});
  const receipt=await save();
  assert.deepEqual(receipt.extraEmptyCrates,four);
  assert.deepEqual(receipt.tenders,legs);
  assert.deepEqual(await recover(),{status:"saved",saleId:receipt.id,extraEmptyCrates:four,tenders:legs});
  await actor(outsider);
  await assert.rejects(recover(),{code:"42501"});
  await actor(owner);
  assert.deepEqual(await snapshot(),{stocks:[4,7,3,6],debts:[4,1,2,1],sales:1,tender_legs:2,receipts:1,receipt_lines:4,attempts:0});
  assert.deepEqual(await save(retryId,[...four].reverse(),true,[...legs].reverse()),receipt);
  await assert.rejects(save(retryId,four.slice(0,3)),{code:"40001"});
  await assert.rejects(save(retryId,four,true,[{method:"cash",amount:3000},{method:"transfer",amount:6000}]),{code:"40001"});
  assert.deepEqual((await db.query("select crate_type from public.crate_obligations where crate_type_id=$1",[four[0].crateTypeId])).rows,
    [{crate_type:"Previously recorded label"}]);
  await db.query("select public.save_business_split_sale($1,$2,$3,'2026-01-01',9000,$4,'[]','[]',$5,null,null,null)",
    [depot,ordinaryId,customer,json([{fixture:"drinks"}]),json(legs)]);
  await assert.rejects(save(ordinaryId,four,false),{code:"40001"});
  assert.deepEqual(await recover(ordinaryId),{status:"unknown"});
  // Deliberate corruption of the disposable receipt shows that a bare-crate
  // request never reports saved from the parent sale alone.
  await db.query("delete from private.checkout_bare_crate_lines where sale_id=$1 and crate_type_id=$2",[receipt.id,four[3].crateTypeId]);
  assert.deepEqual(await recover(),{status:"unknown"});
  await assert.rejects(save(),{code:"40001"});
  assert.equal((await snapshot()).receipt_lines,3);
  if(oldGuard) {
    // The new path must leave a legitimate prior mechanism exact and intact.
    // This isolated transaction does not enter the new bare-crate lease.
    await db.exec(`
      begin;
      insert into public.sales(id,business_id,request_id,customer_id,request_payload)
        values('${id(30)}','${depot}','${id(31)}','${customer}',
          jsonb_build_object('extraEmptyCrate',jsonb_build_object(
            'crateTypeId','${four[0].crateTypeId}'::uuid,'pocketCount',20,'family','IB','quantity',1)));
      insert into private.checkout_extra_crate_attempts values(txid_current(),'${depot}','${id(31)}',
        '${customer}','${owner}','${four[0].crateTypeId}',4,4,20,'IB');
      insert into private.checkout_extra_crate_issues values('${id(30)}','${depot}','${id(31)}',
        '${customer}','${four[0].crateTypeId}',4,4,20,'IB');
    `);
    const prior=(await db.query("select private.is_exact_checkout_extra_crate_delta('empty_crate_stock',$1,null,$2,4,3) as ok",
      [depot,four[0].crateTypeId])).rows[0].ok;
    const wrong=(await db.query("select private.is_exact_checkout_extra_crate_delta('empty_crate_stock',$1,null,$2,4,2) as ok",
      [depot,four[0].crateTypeId])).rows[0].ok;
    assert.equal(prior,true);
    assert.equal(wrong,false);
    await db.exec("rollback");
  }
  const sameType=[{...four[0],observedAvailable:4}];
  const cameBack=[{crateTypeId:four[0].crateTypeId,quantity:3,held:2}];
  const combined=await save(id(51),sameType,false,legs,9000,cameBack);
  assert.deepEqual(combined.extraEmptyCrates,sameType);
  assert.deepEqual((await db.query("select stock_reviewed,returned_same_type,stock_before,stock_after from private.checkout_bare_crate_lines where sale_id=$1",[combined.id])).rows,
    [{stock_reviewed:4,returned_same_type:1,stock_before:5,stock_after:4}]);
  assert.equal((await db.query("select quantity from public.crate_obligations where customer_id=$1 and crate_type_id=$2",[customer,four[0].crateTypeId])).rows[0].quantity,5);
  assert.deepEqual(await save(id(51),sameType,false,legs,9000,cameBack),combined);
  console.log("PASS: four separate crate types saved with both tenders, exact replay changed nothing, and stale fourth crate rolled back the whole sale.");
} finally { await db.close(); }
