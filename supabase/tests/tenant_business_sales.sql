-- Rollback-only tenant business sale writer coverage.
-- CI runs this against the merged M2 dependency stack on disposable PostgreSQL 17.
begin;

-- Install candidates before the first write so this session never caches a
-- whole-naira plan before widening the schema. The exact gate defaults off.
\ir ../../docs/release-evidence/candidate-exact-checkout-kobo-quote.sql
\ir ../../docs/release-evidence/candidate-exact-checkout-money-storage.sql
\ir ../../docs/release-evidence/candidate-exact-receipt-rounding.sql
\ir ../../docs/release-evidence/candidate-tenant-exact-sale-writer.sql
\ir ../../docs/release-evidence/candidate-tenant-exact-customer-payment.sql

insert into auth.users(id) values
 ('89e00000-0000-4000-8000-000000000001'),
 ('89e00000-0000-4000-8000-000000000002'),
 ('89e00000-0000-4000-8000-000000000003'),
 ('89e00000-0000-4000-8000-000000000004');
insert into private.shop_owner(user_id)
 values('89e00000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
insert into public.customers(id,name,phone) values(
 '89e00000-0000-4000-9000-000000000011','Legacy sale fixture','08000890011');
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());

do $validate$
declare r record;n int:=0;
begin
 for r in select ns.nspname s,c.relname t,k.conname
 from pg_constraint k
 join pg_class c on c.oid=k.conrelid
 join pg_namespace ns on ns.oid=c.relnamespace
 join private.legacy_scope_tables() tab
   on tab.schema_name=ns.nspname and tab.table_name=c.relname
 where k.contype='f' and left(k.conname,7)='tenant_'
 loop
  execute format('alter table %I.%I validate constraint %I',r.s,r.t,r.conname);
  n:=n+1;
 end loop;
 if n<>31 then raise exception 'Missing 31 tenant FKs, got %',n;end if;
end;
$validate$;
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());

insert into private.businesses(id,status) values
 ('89e00000-0000-4000-9000-000000000021','setup'),
 ('89e00000-0000-4000-9000-000000000022','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('89e00000-0000-4000-9000-000000000021','89e00000-0000-4000-8000-000000000002','active','owner'),
 ('89e00000-0000-4000-9000-000000000022','89e00000-0000-4000-8000-000000000003','active','owner');

insert into public.business_profiles(business_id,name,address,phone) values
 ('89e00000-0000-4000-9000-000000000021','Depot A','1 A Road, Lagos','08000890021'),
 ('89e00000-0000-4000-9000-000000000022','Depot B','2 B Road, Lagos','08000890022');

-- Admin-only fixture inserts. The operational write trigger is re-enabled
-- before any authenticated business sale is attempted.
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.crate_swap_rules disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.customers disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;

insert into public.crate_types(id,business_id,name,empty_family,pocket_count) values
 ('89e00000-0000-4000-9000-000000000031','89e00000-0000-4000-9000-000000000021','A return crate','NBL',20),
 ('89e00000-0000-4000-9000-000000000032','89e00000-0000-4000-9000-000000000022','B return crate','NBL',20),
 ('89e00000-0000-4000-9000-000000000033','89e00000-0000-4000-9000-000000000021','A replacement crate','NBL',20);
insert into public.crate_swap_rules(business_id,owed_crate_type_id,returned_crate_type_id)
 values('89e00000-0000-4000-9000-000000000021','89e00000-0000-4000-9000-000000000031','89e00000-0000-4000-9000-000000000033');

insert into public.products(
 id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,
 quarter_crate_price,bottle_price,bottles_returnable,empty_family,crate_type,
 bottle_type,crate_type_id,is_active
) values
 ('89e00000-0000-4000-9000-000000000041','89e00000-0000-4000-9000-000000000021',
  'A Lager','50cl',20,8000,4000,2000,500,true,'NBL','A return crate','A return bottle',
  '89e00000-0000-4000-9000-000000000031',true),
 ('89e00000-0000-4000-9000-000000000042','89e00000-0000-4000-9000-000000000022',
  'B Lager','50cl',20,9000,4500,2250,550,true,'NBL','B return crate','B return bottle',
  '89e00000-0000-4000-9000-000000000032',true),
 ('89e00000-0000-4000-9000-000000000043','89e00000-0000-4000-9000-000000000021',
  'A Swap Lager','50cl',20,8000,4000,2000,500,true,'NBL','A return crate','A swap bottle',
  '89e00000-0000-4000-9000-000000000031',true);

insert into public.customers(id,name,phone,business_id,empties_deposit_required) values
 ('89e00000-0000-4000-9000-000000000051','A Customer','08000890051','89e00000-0000-4000-9000-000000000021',false),
 ('89e00000-0000-4000-9000-000000000052','B Customer','08000890052','89e00000-0000-4000-9000-000000000022',false),
 ('89e00000-0000-4000-9000-000000000053','A Returns Customer','08000890053','89e00000-0000-4000-9000-000000000021',false),
 ('89e00000-0000-4000-9000-000000000054','B Partial Returns Customer','08000890054','89e00000-0000-4000-9000-000000000022',false),
 ('89e00000-0000-4000-9000-000000000055','A Swap Customer','08000890055','89e00000-0000-4000-9000-000000000021',false);

insert into public.stock(product_id,total_bottles,business_id) values
 ('89e00000-0000-4000-9000-000000000041',40,'89e00000-0000-4000-9000-000000000021'),
 ('89e00000-0000-4000-9000-000000000042',40,'89e00000-0000-4000-9000-000000000022'),
 ('89e00000-0000-4000-9000-000000000043',20,'89e00000-0000-4000-9000-000000000021');

alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.crate_swap_rules enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.customers enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;

update private.businesses set status='active'
where id in ('89e00000-0000-4000-9000-000000000021','89e00000-0000-4000-9000-000000000022');

do $default_off$
begin
 if (select enabled from private.business_sales_gate where singleton)
    is distinct from false then
  raise exception 'Business sales gate must default OFF';
 end if;
 if has_table_privilege('authenticated','public.sales','INSERT')
    or has_table_privilege('authenticated','public.sale_items','INSERT')
    or has_table_privilege('authenticated','public.stock','UPDATE')
    or has_table_privilege('authenticated','public.money_owed','UPDATE') then
  raise exception 'Authenticated role received direct business sales DML';
 end if;
 if has_function_privilege('anon',
   'public.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)',
   'EXECUTE') then
  raise exception 'Anonymous role can execute business sale RPC';
 end if;
end;
$default_off$;

set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $gate_off$
declare v jsonb;
begin
 if public.can_record_business_sale('89e00000-0000-4000-9000-000000000021') then
  raise exception 'Sale capability check returned true while the gate was OFF';
 end if;
 begin
  v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000061',
   '89e00000-0000-4000-9000-000000000051',
   (pg_catalog.now() at time zone 'Africa/Lagos')::date,
   3000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
  raise exception 'Business sale succeeded while its gate was OFF' using errcode='PT001';
 exception when insufficient_privilege then null;
 end;
 if exists(select 1 from public.sales where request_id='89e00000-0000-4000-9000-000000000061') then
  raise exception 'Gate-off attempt left a sale row';
 end if;
end;
$gate_off$;
reset role;

update private.business_sales_gate set enabled=true where singleton;
update private.business_selection_gate set enabled=true where singleton;

do $sale_preflight$
begin
 if not private.business_sale_write_allowed(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-8000-000000000002'
 ) then
  raise exception 'Business sale helper rejected the active owner or enabled gates';
 end if;
 if not exists(select 1 from public.customers
   where id='89e00000-0000-4000-9000-000000000051'
     and business_id='89e00000-0000-4000-9000-000000000021') then
  raise exception 'Business sale fixture customer is not tenant-linked';
 end if;
end;
$sale_preflight$;

set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $owner_a$
declare v jsonb; replayed jsonb; sale_id uuid; business_date date;
begin
 business_date:=(pg_catalog.now() at time zone 'Africa/Lagos')::date;
 if not public.can_record_business_sale('89e00000-0000-4000-9000-000000000021') then
  raise exception 'Owner A capability check failed after enabling the sales gate';
 end if;
 v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000061',
   '89e00000-0000-4000-9000-000000000051',
   business_date,3000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
 sale_id:=(v->>'id')::uuid;
 if v->>'businessId'<>'89e00000-0000-4000-9000-000000000021'
    or v->>'total'<>'8000' or v->>'paid'<>'3000' or v->>'owing'<>'5000' then
  raise exception 'A sale result incorrect: %',v;
 end if;
 replayed:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000061',
   '89e00000-0000-4000-9000-000000000051',
   business_date,3000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
 if (replayed->>'id')::uuid<>sale_id then
  raise exception 'Exact retry created a second sale: %',replayed;
 end if;
 if (select total_bottles from public.stock where product_id='89e00000-0000-4000-9000-000000000041')<>20
    or (select amount from public.money_owed where customer_id='89e00000-0000-4000-9000-000000000051')<>5000
    or (select quantity from public.crate_obligations where customer_id='89e00000-0000-4000-9000-000000000051')<>1
    or (select quantity from public.bottle_obligations where customer_id='89e00000-0000-4000-9000-000000000051')<>20
    or (select count(*) from public.sales where business_id='89e00000-0000-4000-9000-000000000021')<>1
    or (select count(*) from public.stock_movements where business_id='89e00000-0000-4000-9000-000000000021' and movement_type='sale')<>1 then
  raise exception 'Sale retry double-counted stock, debt or empties';
 end if;
 if not exists(
  select 1 from public.sales s
  where s.id=sale_id and s.receipt_business->>'name'='Depot A'
    and s.receipt_business->>'address'='1 A Road, Lagos'
    and s.receipt_business->>'phone'='08000890021'
    and s.receipt_customer_name='A Customer'
 ) then
  raise exception 'Receipt snapshot did not capture the correct business/customer';
 end if;
 begin
  perform public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000061',
   '89e00000-0000-4000-9000-000000000051',
   business_date,4000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
  raise exception 'Changed-payload retry overwrote the sale' using errcode='PT001';
 exception when invalid_parameter_value then null;
 end;
 begin
  perform public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000062',
   '89e00000-0000-4000-9000-000000000051',
   business_date,16000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":2,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":20},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
  raise exception 'Sale oversold inventory' using errcode='PT001';
 exception when invalid_parameter_value then null;
 end;
 if (select count(*) from public.sales where business_id='89e00000-0000-4000-9000-000000000021')<>1 then
  raise exception 'Failed/oversold attempts left a sale row';
 end if;
end;
$owner_a$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000003',true);
do $owner_b$
declare v jsonb; business_date date;
begin
 business_date:=(pg_catalog.now() at time zone 'Africa/Lagos')::date;
 if public.can_record_business_sale('89e00000-0000-4000-9000-000000000021')
    or not public.can_record_business_sale('89e00000-0000-4000-9000-000000000022') then
  raise exception 'Owner B capability check leaked or denied tenant access';
 end if;
 begin
  perform public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000071',
   '89e00000-0000-4000-9000-000000000051',
   business_date,3000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":20},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
  raise exception 'B owner wrote A business sale' using errcode='PT001';
 exception when insufficient_privilege then null;
 end;
 -- The same request UUID is valid in a different tenant: idempotency is
 -- business-scoped rather than a cross-depot collision.
 v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000022',
   '89e00000-0000-4000-9000-000000000061',
   '89e00000-0000-4000-9000-000000000052',
   business_date,9000,'transfer',
   '[{"productId":"89e00000-0000-4000-9000-000000000042","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":9000,"half":4500,"quarter":2250,"bottle":550,"size":20,"crate":"89e00000-0000-4000-9000-000000000032","returnable":true,"bottleType":"B return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]'::jsonb,
   '[]'::jsonb,'[]'::jsonb);
 if v->>'businessId'<>'89e00000-0000-4000-9000-000000000022' or v->>'total'<>'9000' then
  raise exception 'B sale failed or crossed tenant: %',v;
 end if;
 if (select count(*) from public.sales where business_id='89e00000-0000-4000-9000-000000000021')<>0 then
  raise exception 'B owner can read A sales through RLS';
 end if;
 if (select count(*) from public.sale_items where business_id='89e00000-0000-4000-9000-000000000021')<>0 then
  raise exception 'B owner can read A sale items through RLS';
 end if;
end;
$owner_b$;
reset role;

-- Verify a partial same-type return records only the containers physically
-- received and leaves the outstanding bottle obligation with this customer.
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000003',true);
do $partial_returns$
declare v jsonb; business_date date;
begin
 business_date:=(pg_catalog.now() at time zone 'Africa/Lagos')::date;
 v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000022',
   '89e00000-0000-4000-9000-000000000082',
   '89e00000-0000-4000-9000-000000000054',
   business_date,9000,'transfer',
   '[{"productId":"89e00000-0000-4000-9000-000000000042","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":9000,"half":4500,"quarter":2250,"bottle":550,"size":20,"crate":"89e00000-0000-4000-9000-000000000032","returnable":true,"bottleType":"B return bottle","stock":20},"cratesTaken":1,"returnedCrates":1,"returnedBottles":10}]'::jsonb,
   '[{"crateTypeId":"89e00000-0000-4000-9000-000000000032","quantity":1}]'::jsonb,
   '[{"bottleType":"B return bottle","quantity":10}]'::jsonb
 );
 if v->>'owing'<>'0'
    or (select quantity from public.empty_crate_stock where crate_type_id='89e00000-0000-4000-9000-000000000032')<>1
    or (select quantity from public.empty_bottle_stock where business_id='89e00000-0000-4000-9000-000000000022' and bottle_type='B return bottle')<>10
    or exists(select 1 from public.crate_obligations where customer_id='89e00000-0000-4000-9000-000000000054')
    or (select quantity from public.bottle_obligations where customer_id='89e00000-0000-4000-9000-000000000054')<>10 then
  raise exception 'Partial returned empties or remaining bottle obligation are incorrect: %',v;
 end if;
end;
$partial_returns$;
reset role;

-- Verify a full crate-and-bottle return is attached to the correct sale and
-- replenishes only the matching depot's empty inventory.
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $returns$
declare v jsonb; business_date date;
begin
 business_date:=(pg_catalog.now() at time zone 'Africa/Lagos')::date;
 v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000081',
   '89e00000-0000-4000-9000-000000000053',
   business_date,8000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":20},"returnedCrates":1,"returnedBottles":20}]'::jsonb,
   '[{"crateTypeId":"89e00000-0000-4000-9000-000000000031","quantity":1}]'::jsonb,
   '[{"bottleType":"A return bottle","quantity":20}]'::jsonb
 );
 if v->>'owing'<>'0'
    or (select quantity from public.empty_crate_stock where crate_type_id='89e00000-0000-4000-9000-000000000031')<>1
    or (select quantity from public.empty_bottle_stock where business_id='89e00000-0000-4000-9000-000000000021' and bottle_type='A return bottle')<>20
    or exists(select 1 from public.crate_obligations where customer_id='89e00000-0000-4000-9000-000000000053')
    or exists(select 1 from public.bottle_obligations where customer_id='89e00000-0000-4000-9000-000000000053') then
  raise exception 'Returned crate/bottle stock or obligations are incorrect: %',v;
 end if;
end;
$returns$;
reset role;

-- Different-type crate returns must be linked to the exact sale by an
-- accepted owner decision and an allowed depot swap rule.
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $configured_crate_swap$
declare v jsonb; v_sale_id uuid; business_date date;
begin
 business_date:=(pg_catalog.now() at time zone 'Africa/Lagos')::date;
 v:=public.save_business_sale_v2(
   '89e00000-0000-4000-9000-000000000021',
   '89e00000-0000-4000-9000-000000000083',
   '89e00000-0000-4000-9000-000000000055',
   business_date,8000,'cash',
   '[{"productId":"89e00000-0000-4000-9000-000000000043","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A swap bottle","stock":20},"cratesTaken":1,"returnedCrates":1,"returnedBottles":0,"emptyDecisions":[{"kind":"crate","productId":"89e00000-0000-4000-9000-000000000043","quantity":1,"returnedType":"89e00000-0000-4000-9000-000000000033","decision":"accept"}]}]'::jsonb,
   '[{"crateTypeId":"89e00000-0000-4000-9000-000000000033","quantity":1}]'::jsonb,
   '[]'::jsonb
 );
 v_sale_id:=(v->>'id')::uuid;
 if v->>'owing'<>'0'
    or (select quantity from public.empty_crate_stock where crate_type_id='89e00000-0000-4000-9000-000000000033')<>1
    or exists(select 1 from public.crate_obligations where customer_id='89e00000-0000-4000-9000-000000000055')
    or (select quantity from public.bottle_obligations where customer_id='89e00000-0000-4000-9000-000000000055')<>20
    or not exists(select 1 from public.sale_empty_crate_returns
       where sale_empty_crate_returns.sale_id=v_sale_id and crate_type_id='89e00000-0000-4000-9000-000000000033' and quantity=1)
    or not exists(select 1 from public.sale_empty_decisions
       where sale_empty_decisions.sale_id=v_sale_id and kind='crate'
         and returned_type='89e00000-0000-4000-9000-000000000033'
         and decision='accept') then
  raise exception 'Configured different-type crate return was not accepted and linked to the sale: %',v;
 end if;
end;
$configured_crate_swap$;
reset role;

-- No other tenant's inventory or balances changed.
do $final$
begin
 if (select total_bottles from public.stock where product_id='89e00000-0000-4000-9000-000000000041')<>0
    or (select total_bottles from public.stock where product_id='89e00000-0000-4000-9000-000000000042')<>0
    or (select total_bottles from public.stock where product_id='89e00000-0000-4000-9000-000000000043')<>0
    or (select amount from public.money_owed where customer_id='89e00000-0000-4000-9000-000000000051')<>5000
    or (select count(*) from public.sales where business_id='89e00000-0000-4000-9000-000000000021')<>3
    or (select count(*) from public.sales where business_id='89e00000-0000-4000-9000-000000000022')<>2 then
  raise exception 'Final tenant sale state is inconsistent';
 end if;
end;
$final$;

-- Rehearse a real tenant writer with kobo in the same disposable database.
-- Leave the schema, exact capability and authenticated grants unchanged on rollback.

alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count) values
 ('89e00000-0000-4000-9000-000000000034','89e00000-0000-4000-9000-000000000021','A 12-pack','NBL',12);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,bottle_price,
 bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active)
values ('89e00000-0000-4000-9000-000000000044','89e00000-0000-4000-9000-000000000021',
 '33 fixture','60 cl',12,10300,1100,true,'NBL','A 12-pack','A 33 bottle',
 '89e00000-0000-4000-9000-000000000034',true);
insert into public.stock(product_id,business_id,total_bottles) values
 ('89e00000-0000-4000-9000-000000000044','89e00000-0000-4000-9000-000000000021',24);
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;

create function pg_temp.save_exact_fixture(p_request uuid, p_paid numeric)
returns jsonb language sql security invoker as $$
select public.save_business_sale_v2(
 '89e00000-0000-4000-9000-000000000021', p_request,
 '89e00000-0000-4000-9000-000000000053',
 (now() at time zone 'Africa/Lagos')::date,p_paid,'transfer',
 '[{"productId":"89e00000-0000-4000-9000-000000000044","priceVersion":"exact-naira10-up-v3","mode":"wholesale","quantity":{"crates":1,"fraction":0,"bottles":1},"expected":{"full":10300,"half":null,"quarter":null,"bottle":1100,"size":12,"crate":"89e00000-0000-4000-9000-000000000034","returnable":true,"bottleType":"A 33 bottle","stock":24},"returnedCrates":1,"returnedBottles":13}]'::jsonb,
 '[{"crateTypeId":"89e00000-0000-4000-9000-000000000034","quantity":1}]'::jsonb,
 '[{"bottleType":"A 33 bottle","quantity":13}]'::jsonb
);
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $gate$
begin
 begin
   perform pg_temp.save_exact_fixture('89e00000-0000-4000-9000-000000000097',10000);
   raise exception 'Exact pricing must default off';
 exception when insufficient_privilege then null; end;
end;
$gate$;
reset role;

-- Explicit synthetic opt-in, never a production switch.
update private.exact_checkout_gate set enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $save$
declare result jsonb; retry jsonb; sale uuid; receipt jsonb; token uuid;
begin
 result := pg_temp.save_exact_fixture('89e00000-0000-4000-9000-000000000097',10000);
 sale := (result->>'id')::uuid;
 select verification_token into token from public.sales where id=sale;
 receipt := public.verify_receipt(token);
 if receipt->'pricing' is distinct from '{"version":"exact-naira10-up-v3","subtotalKobo":"1115833","roundingKobo":"167"}'::jsonb
    or (receipt->>'total')::numeric is distinct from 11160
    or (receipt#>>'{items,0,amount}')::numeric is distinct from 11158.33 then
   raise exception 'Receipt lost the saved rounding evidence: %',receipt;
 end if;
 if public.verify_receipt('89e00000-0000-4000-9000-000000000099') is not null or
    has_table_privilege('authenticated','private.exact_receipt_rounding','INSERT') or
    has_table_privilege('anon','private.exact_receipt_rounding','SELECT') then
   raise exception 'Rounding evidence exposed without its receipt token or behind a client write';
 end if;
 retry := pg_temp.save_exact_fixture('89e00000-0000-4000-9000-000000000097',10000);
 if (retry->>'id')::uuid is distinct from sale
    or (result->>'total')::numeric is distinct from 11160
    or (result->>'paid')::numeric is distinct from 10000
    or (result->>'owing')::numeric is distinct from 1160 then
   raise exception 'Exact sale or retry lost money or duplicated the sale: %', result;
 end if;
 if not exists (select 1 from public.sales where id=sale and total_amount=11160
         and paid_amount=10000 and receipt_customer_name='A Returns Customer')
    or not exists (select 1 from public.sale_items where sale_id=sale and line_total=11158.33
         and total_bottles=13 and whole_crates=1 and crates_returned=1 and bottles_returned=13)
    or (select amount from public.money_owed where customer_id='89e00000-0000-4000-9000-000000000053') is distinct from 1160
    or (select total_bottles from public.stock where product_id='89e00000-0000-4000-9000-000000000044') is distinct from 11
    or (select count(*) from public.stock_movements where sale_id=sale) is distinct from 1::bigint then
   raise exception 'Exact sale did not preserve receipt, stock, empties and debt together.';
 end if;
 begin
   perform pg_temp.save_exact_fixture('89e00000-0000-4000-9000-000000000097',9999.99);
   raise exception 'Changed retry payload must not replay';
 exception when invalid_parameter_value then null; end;
end;
$save$;
reset role;
update private.exact_checkout_gate set enabled=false where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $replay$
begin
 if (pg_temp.save_exact_fixture('89e00000-0000-4000-9000-000000000097',10000)->>'total')::numeric is distinct from 11160 then
   raise exception 'A paused gate must still allow exact idempotent replay.';
 end if;
end;
$replay$;
reset role;

-- The existing customer-payment gate still controls writes. Pausing new
-- exact-priced sales must not strand a customer with an existing balance.
update private.business_customer_payment_gate set enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $debt_payment$
declare
  v jsonb;
  again jsonb;
  b constant uuid := '89e00000-0000-4000-9000-000000000021';
  r constant uuid := '89e00000-0000-4000-9000-000000000098';
  c constant uuid := '89e00000-0000-4000-9000-000000000053';
  business_date date := (now() at time zone 'Africa/Lagos')::date;
begin
 v:=public.record_business_customer_payment(b,r,c,1160,business_date,'transfer');
 again:=public.record_business_customer_payment(b,r,c,1160,business_date,'transfer');
 if (v - 'savedReplay') is distinct from (again - 'savedReplay') or again->>'savedReplay' is distinct from 'true'
    or (select amount from public.money_owed where business_id=b and customer_id=c) is distinct from 0::numeric
    or (select count(*) from public.customer_payments where business_id=b and request_id=r and amount=1160 and owed_after=0) is distinct from 1::bigint then
   raise exception 'Later kobo payment did not settle exactly once: %',v;
 end if;
end;
$debt_payment$;
reset role;
rollback;
