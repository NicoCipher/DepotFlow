-- Run only on an isolated checkout rehearsal database after the held recovery
-- migration. This exercises the real sale writer and rolls back all fixtures.
begin;
do $guard$
begin
  if not exists(select 1 from private.business_sales_gate where singleton and not enabled)
    or to_regprocedure('public.check_business_sale_request(uuid,uuid,boolean)') is null
    or has_function_privilege('anon','public.check_business_sale_request(uuid,uuid,boolean)','EXECUTE')
    or not has_function_privilege('authenticated','public.check_business_sale_request(uuid,uuid,boolean)','EXECUTE')
    or has_table_privilege('authenticated','private.business_sale_request_fences','INSERT')
    or exists(select 1 from private.businesses where legacy_singleton is null)
  then raise exception 'Expected a clean, default-off disposable checkout database'; end if;
end;
$guard$;

-- Disposable pilot rehearsal only: a global enable without a named depot must
-- fail. Use the same scoped row for preflight and the authoritative locked write.
alter table private.business_sales_gate
  add column pilot_business_id uuid references private.businesses(id) on delete restrict,
  add constraint held_business_sales_must_be_scoped check (not enabled or pilot_business_id is not null);

do $scope_writer$
declare
  v text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
  anchor constant text:='perform 1 from private.business_sales_gate where enabled is true for share;';
begin
  if (length(v)-length(replace(v,anchor,'')))/length(anchor) <> 1 then
    raise exception 'Sale writer drifted; re-review the gate before testing';
  end if;
  execute replace(v,anchor,
    'perform 1 from private.business_sales_gate where singleton is true and enabled is true and pilot_business_id=p_business_id for share;');
  begin
    update private.business_sales_gate set enabled=true where singleton;
    raise exception 'Unscoped release unexpectedly succeeded';
  exception when check_violation then null; end;
end;
$scope_writer$;

create or replace function private.business_sale_write_allowed(p_business_id uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path=''
as $scope_preflight$
 select p_business_id is not null and p_actor is not null
   and exists(select 1 from private.legacy_write_scope_gate g where g.singleton and g.enabled)
   and exists(select 1 from private.business_sales_gate g
              where g.singleton and g.enabled and g.pilot_business_id=p_business_id)
   and exists(select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=p_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null);
$scope_preflight$;

insert into auth.users(id) values
 ('a7300000-0000-4000-8000-000000000001'),
 ('a7300000-0000-4000-8000-000000000002'),
 ('a7300000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id)
 values ('a7300000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('a7300000-0000-4000-9000-000000000001','active'),
 ('a7300000-0000-4000-9000-000000000002','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('a7300000-0000-4000-9000-000000000001','a7300000-0000-4000-8000-000000000002','active','owner'),
 ('a7300000-0000-4000-9000-000000000002','a7300000-0000-4000-8000-000000000003','active','owner');
insert into public.business_profiles(business_id,name,address,phone)
 values ('a7300000-0000-4000-9000-000000000001','Disposable checkout depot','Test Road, Lagos','08000000001');

-- These are synthetic stock fixtures only. Re-enable the actual write
-- guards before any owner-level status or sale calls.
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.customers disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
 values ('a7300000-0000-4000-9000-000000000031','a7300000-0000-4000-9000-000000000001','A return crate','NBL',20);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active)
 values ('a7300000-0000-4000-9000-000000000041','a7300000-0000-4000-9000-000000000001','A Lager','50cl',20,8000,4000,2000,
 500,true,'NBL','A return crate','A return bottle','a7300000-0000-4000-9000-000000000031',true);
insert into public.customers(id,name,phone,business_id,empties_deposit_required)
 values ('a7300000-0000-4000-9000-000000000051','A customer','08000000051','a7300000-0000-4000-9000-000000000001',false);
insert into public.stock(product_id,total_bottles,business_id)
 values ('a7300000-0000-4000-9000-000000000041',40,'a7300000-0000-4000-9000-000000000001');
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.customers enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;

create function pg_temp.checkout_fixture_sale(p_request uuid) returns jsonb
language sql security invoker set search_path='' as $sale$
 select public.save_business_sale_v2(
  'a7300000-0000-4000-9000-000000000001',p_request,
  'a7300000-0000-4000-9000-000000000051',
  (pg_catalog.now() at time zone 'Africa/Lagos')::date,8000,'cash',
  '[{"productId":"a7300000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"a7300000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"cratesTaken":1,"returnedCrates":1,"returnedBottles":20}]'::jsonb,
  '[{"crateTypeId":"a7300000-0000-4000-9000-000000000031","quantity":1}]'::jsonb,
  '[{"bottleType":"A return bottle","quantity":20}]'::jsonb
 );
$sale$;

set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $paused$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
        kept constant uuid:='a7300000-0000-4000-9000-000000000061';
        closed constant uuid:='a7300000-0000-4000-9000-000000000062';
begin
 if public.can_record_business_sale(d) then raise exception 'Default-off checkout accepted sales'; end if;
 if public.check_business_sale_request(d,kept,false)->>'status' is distinct from 'unknown'
 then raise exception 'Read-only recovery probe changed status'; end if;
 begin
   perform pg_temp.checkout_fixture_sale(kept);
   raise exception 'Gate-off attempt saved a sale' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if public.check_business_sale_request(d,closed,true)->>'status' is distinct from 'closed'
 then raise exception 'Uncommitted request could not be closed on pause'; end if;
end;
$paused$;
reset role;

-- Only this rollback-only fixture opens the gate for a synthetic cash sale.
update private.business_sales_gate set enabled=true,
 pilot_business_id='a7300000-0000-4000-9000-000000000001' where singleton;
set local role authenticated;
do $other_depot$
declare d constant uuid:='a7300000-0000-4000-9000-000000000002';
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 if public.can_record_business_sale(d) then raise exception 'Other active depot was offered checkout'; end if;
 begin
  perform public.save_business_sale_v2(d,gen_random_uuid(),gen_random_uuid(),current_date,1,'cash','[]','[]','[]');
  raise exception 'Other active depot passed the sale gate';
 exception when insufficient_privilege then
  if sqlerrm is distinct from 'Business sales are not available' then raise; end if;
 end;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
end;
$other_depot$;
do $saved$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
        kept constant uuid:='a7300000-0000-4000-9000-000000000061';
        closed constant uuid:='a7300000-0000-4000-9000-000000000062';
        original jsonb;
begin
 if not public.can_record_business_sale(d) then raise exception 'Selected depot was not offered checkout'; end if;
 begin
   perform pg_temp.checkout_fixture_sale(closed);
   raise exception 'Closed request left a sale' using errcode='PT001';
 exception when check_violation then
   if sqlerrm not like '%request was closed%' then raise; end if;
 end;
 original:=pg_temp.checkout_fixture_sale(kept);
 if original->>'id' is null or (pg_temp.checkout_fixture_sale(kept)->>'id') is distinct from (original->>'id')
 then raise exception 'Retry did not recover the original sale'; end if;
 perform set_config('depotflow_test.receipt_id',original->>'id',true);
end;
$saved$;
reset role;
update private.business_sales_gate set enabled=false where singleton;
set local role authenticated;
do $recover$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
        kept constant uuid:='a7300000-0000-4000-9000-000000000061';
        saved jsonb;
begin
 saved:=public.check_business_sale_request(d,kept,true);
 if saved->>'status' is distinct from 'saved'
   or saved->>'saleId' is distinct from current_setting('depotflow_test.receipt_id')
 then raise exception 'Committed receipt not recovered on pause'; end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
   perform public.check_business_sale_request(d,kept,false);
   raise exception 'Wrong owner recovered a sale' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
end;
$recover$;
reset role;

do $ledger$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
begin
 if (select count(*) from public.sales where business_id=d)<>1
 or (select count(*) from public.stock_movements where business_id=d and movement_type='sale')<>1
 or (select sum(total_bottles) from public.stock where business_id=d) is distinct from 20::bigint
 or (select sum(quantity) from public.empty_crate_stock where business_id=d) is distinct from 1::bigint
 or (select sum(quantity) from public.empty_bottle_stock where business_id=d) is distinct from 20::bigint
 or exists(select 1 from public.money_owed where business_id=d)
 or (select count(*) from private.business_sale_request_fences where business_id=d)<>1
 or (select enabled from private.business_sales_gate where singleton) is distinct from false
 then raise exception 'Checkout recovery rehearsal left an unexpected ledger or gate state'; end if;
end;
$ledger$;
rollback;
