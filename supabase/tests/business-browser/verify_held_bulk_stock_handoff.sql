-- Disposable DB test. All rows and gate settings roll back.
begin;
insert into auth.users(id) values
 ('ab960000-0000-4000-8000-000000000001'),
 ('ab960000-0000-4000-8000-000000000002'),
 ('ab960000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab960000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab960000-0000-4000-9000-000000000001','setup'),('ab960000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab960000-0000-4000-9000-000000000001','ab960000-0000-4000-8000-000000000002','active','owner'),
 ('ab960000-0000-4000-9000-000000000002','ab960000-0000-4000-8000-000000000003','active','owner');
do $off$
begin
 if exists(select 1 from private.depot_preprice_gate where enabled) then
  raise exception 'New guided opening must default off';
 end if;
end;
$off$;
do $pilot$ begin
 if exists(select 1 from information_schema.columns where table_schema='private' and table_name='depot_preprice_gate' and column_name='pilot_business_id') then
  execute 'update private.depot_preprice_gate set enabled=true,pilot_business_id=''ab960000-0000-4000-9000-000000000001''';
 else update private.depot_preprice_gate set enabled=true; end if;
end $pilot$;
update private.business_assortment_setup_gate set enabled=true;
update private.business_physical_opening_gate set enabled=true;
update private.business_product_stock_count_gate set enabled=true;
update private.business_crate_count_gate set enabled=true;
update private.business_bottle_count_gate set enabled=true;
update private.business_opening_readiness_gate set enabled=true;

select set_config('bulk.gold',(select id::text from public.product_catalogue where name='Goldberg'),true);
select set_config('bulk.three',(select id::text from public.product_catalogue where name='33'),true);
select set_config('bulk.life',(select id::text from public.product_catalogue where name='Life'),true);
select set_config('bulk.trophy',(select id::text from public.product_catalogue where name='Trophy'),true);
select set_config('bulk.malta',(select id::text from public.product_catalogue where name='Malta'),true);
select set_config('bulk.black',(select id::text from public.product_catalogue where name='Chamdor'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab960000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab960000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab960000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;
reset role;
update private.depot_goldberg_handoff_gate set enabled=true,business_id='ab960000-0000-4000-9000-000000000001';
set local role authenticated;
do $prepare$
declare
 d constant uuid:='ab960000-0000-4000-9000-000000000001';
 a uuid:=current_setting('bulk.gold')::uuid;
 b uuid:=current_setting('bulk.three')::uuid;
 sel uuid;
begin
 perform public.save_depot_bulk_drink_counts(d,jsonb_build_array(jsonb_build_object('id',b,'full',0,'loose',0)));
 sel:=(public.save_depot_opening_drink_selection(d,null,array[a,b])->>'revision')::uuid;
 perform public.save_depot_opening_returns(d,1,null,'{"NB":{"complete:nb":7},"IB":{},"GN":{}}');
 perform public.save_depot_opening_price_drafts(d,sel,jsonb_build_array(
  jsonb_build_object('id',a,'revision',null,'kind','crate','units',12,'cost',8600,'selling',12000,'loose',null),
  jsonb_build_object('id',b,'revision',null,'kind','crate','units',12,'cost',null,'selling',10000,'loose',1000)
 ));
 if public.rehearse_depot_bulk_stock(d,null)->>'state' is distinct from 'blocked'
  or public.rehearse_depot_bulk_stock(d,repeat('0',64))->>'state' is distinct from 'blocked'
 then raise exception 'The count-only reference was treated as approved'; end if;
end;
$prepare$;
reset role;
-- An on-hand-only opening does not create an operational product for a
-- checked-zero drink with missing physical evidence. Exercise behind the
-- same activation hold, then discard this case before testing full mode.
update private.business_cost_history_gate set enabled=true;
set local role authenticated;
do $on_hand$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
 b uuid:=current_setting('bulk.three')::uuid;
 plan jsonb; posted jsonb;
begin
 begin
  plan:=public.rehearse_depot_bulk_stock(d,null,true);
  if not plan @> jsonb_build_object('state','ready','scope','on_hand','count',1,'deferredCheckedZero',jsonb_build_array(b))
  then raise exception 'Checked zero was not kept out of the operational plan'; end if;
  posted:=public.rehearse_depot_bulk_stock(d,plan->>'reviewToken',true);
  if posted->>'state' is distinct from 'posted'
   or posted->'deferredCheckedZero' is distinct from jsonb_build_array(b)
   or (select count(*) from public.products where business_id=d)<>1
   or (select count(*) from public.stock where business_id=d)<>1
   or exists(select from public.products where business_id=d and catalogue_product_id=b)
   or public.rehearse_depot_bulk_stock(d,plan->>'reviewToken',true) is distinct from posted
   or public.can_record_business_sale(d)
  then raise exception 'Checked zero was posted, receipt replay failed, or sales opened'; end if;
  begin
   perform public.rehearse_depot_bulk_stock(d,plan->>'reviewToken',false);
   raise exception 'On-hand receipt replayed under full-selection scope';
  exception when invalid_parameter_value then null; end;
  raise exception using errcode='PT231',message='Discard on-hand test changes';
 exception when sqlstate 'PT231' then null; end;
end;
$on_hand$;
reset role;
update private.business_cost_history_gate set enabled=false;

-- If a formerly zero row now has one bottle, it must be verified like any
-- other item. An old review cannot silently exclude the newly counted unit.
savepoint held_positive_drift;
set local role authenticated;
select set_config('bulk.on_hand_token',public.rehearse_depot_bulk_stock(
 'ab960000-0000-4000-9000-000000000001',null,true)->>'reviewToken',true);
reset role;
update private.depot_bulk_drink_counts set loose_bottles=1
 where catalogue_id=current_setting('bulk.three')::uuid;
set local role authenticated;
do $on_hand_drift$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
begin
 if public.rehearse_depot_bulk_stock(d,current_setting('bulk.on_hand_token'),true)->>'state' is distinct from 'blocked'
 then raise exception 'New positive stock was treated as verified or excluded'; end if;
end;
$on_hand_drift$;
rollback to savepoint held_positive_drift;
release savepoint held_positive_drift;
reset role;

-- A missing count is not an attested zero and must block the same opening.
savepoint held_missing_count;
delete from private.depot_bulk_drink_counts where catalogue_id=current_setting('bulk.three')::uuid;
set local role authenticated;
do $on_hand_missing$
begin
 if public.rehearse_depot_bulk_stock('ab960000-0000-4000-9000-000000000001',null,true)->>'state'
    is distinct from 'blocked'
 then raise exception 'Missing count was treated as checked zero'; end if;
end;
$on_hand_missing$;
rollback to savepoint held_missing_count;
release savepoint held_missing_count;
reset role;

-- Only a synthetic approval in this rollback-only database. No actual
-- catalogue assertion about 33's bottle size is made by this fixture.
update private.crate_reference_drinks set setup_ready=true,bottle_size='60 cl'
 where catalogue_id=current_setting('bulk.three')::uuid;
-- Editing dimensions in place may not evade review merely because the
-- package size and release number are unchanged.
set local role authenticated;
select set_config('bulk.old_token',public.rehearse_depot_bulk_stock(
 'ab960000-0000-4000-9000-000000000001',null)->>'reviewToken',true);
reset role;
update private.crate_reference_drinks set bottle_size='55 cl'
 where catalogue_id=current_setting('bulk.three')::uuid;
set local role authenticated;
do $physical$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
begin
 if current_setting('bulk.old_token') is null or public.rehearse_depot_bulk_stock(d,null)->>'reviewToken'=current_setting('bulk.old_token')
 then raise exception 'A physical reference edit did not invalidate the fingerprint'; end if;
 begin
  perform public.rehearse_depot_bulk_stock(d,current_setting('bulk.old_token'));
  raise exception 'A stale physical reference approved stock posting';
 exception when serialization_failure then null; end;
end;
$physical$;
reset role;
-- Missing cost gate must roll back product creation without discarding the draft.
set local role authenticated;
do $cost_gate$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
 p jsonb:=public.rehearse_depot_bulk_stock(d,null);
begin
 begin
  perform public.rehearse_depot_bulk_stock(d,p->>'reviewToken');
  raise exception 'Saved cost was silently discarded';
 exception when insufficient_privilege then
  if sqlerrm not like '%buying-cost history is not available%' then raise; end if;
 end;
end;
$cost_gate$;
reset role;
do $cost_held$ begin
 if exists(select from public.products where business_id='ab960000-0000-4000-9000-000000000001')
  or exists(select from public.product_cost_history where business_id='ab960000-0000-4000-9000-000000000001')
  or exists(select from public.stock where business_id='ab960000-0000-4000-9000-000000000001')
 then raise exception 'Cost gate failure left partial data'; end if;
end $cost_held$;
update private.business_cost_history_gate set enabled=true;

-- Inject a second-write failure to prove the whole batch is atomic, not
-- merely idempotent per drink.
create function private.test_held_fail_second_stock() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if (select count(*) from public.products where business_id=new.business_id)>=2 then
  raise exception 'Test second write failure' using errcode='23514';
 end if;
 return new;
end;
$$;
create trigger test_held_fail_second_stock before insert on public.stock
for each row execute function private.test_held_fail_second_stock();
set local role authenticated;
do $fail$
declare
 d constant uuid:='ab960000-0000-4000-9000-000000000001';
 p jsonb:=public.rehearse_depot_bulk_stock(d,null);
begin
 if p->>'state' is distinct from 'ready' or p->>'count' is distinct from '2'
 then raise exception 'Two verified test drinks were not ready'; end if;
 begin
  perform public.rehearse_depot_bulk_stock(d,p->>'reviewToken');
  raise exception 'Batch did not hit the injected failure';
 exception when check_violation then
  if sqlerrm not like '%Test second write failure%' then raise; end if;
 end;
end;
$fail$;
reset role;
do $rollback$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
begin
 if exists(select from public.stock where business_id=d)
  or exists(select from public.products where business_id=d)
  or exists(select from public.crate_types where business_id=d)
  or exists(select from private.business_physical_opening_lines where business_id=d)
  or exists(select from public.product_cost_history where business_id=d)
  or exists(select from private.held_bulk_stock_handoff where business_id=d)
 then raise exception 'Second write failure partially posted stock'; end if;
end;
$rollback$;
drop trigger test_held_fail_second_stock on public.stock;
drop function private.test_held_fail_second_stock();
set local role authenticated;
do $success$
declare
 d constant uuid:='ab960000-0000-4000-9000-000000000001';
 p jsonb:=public.rehearse_depot_bulk_stock(d,null);
 r jsonb;
begin
 r:=public.rehearse_depot_bulk_stock(d,p->>'reviewToken');
 if r->>'state' is distinct from 'posted' or jsonb_array_length(r->'posted') is distinct from 2
  or public.rehearse_depot_bulk_stock(d,p->>'reviewToken') is distinct from r
  or not exists(select from jsonb_array_elements(r->'posted') entry
   where entry->>'catalogueId'=current_setting('bulk.gold') and entry#>>'{costEvent,costPrice}'='8600')
  or r#>>'{returns,counts,NB,complete:nb}' is distinct from '7'
 then raise exception 'Batch receipt or retry lost evidence'; end if;
end;
$success$;
reset role;
do $final$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
begin
 if (select count(*) from public.stock where business_id=d)<>2
  or (select sum(total_bottles) from public.stock where business_id=d)<>246
  or not exists(select from public.stock where business_id=d and total_bottles=0)
  or (select count(*) from public.crate_types where business_id=d)<>1
  or not exists(select from public.products where business_id=d and name='Goldberg' and bottle_price is null and full_crate_price=12000)
  or (select count(*) from public.product_cost_history where business_id=d)<>1
  or not exists(select from public.product_cost_history where business_id=d and
   catalogue_product_id=current_setting('bulk.gold')::uuid and cost_price=8600
   and effective_on=(now() at time zone 'Africa/Lagos')::date)
  or exists(select from public.sales where business_id=d)
  or exists(select from public.empty_crate_stock where business_id=d)
 then raise exception 'Shared crate, checked zero or ledger separation failed'; end if;
 begin
  update private.businesses set status='active' where id=d;
  raise exception 'Held batch activated';
 exception when insufficient_privilege then null; end;
end;
$final$;

-- Test the exact staged crate-only SKU at checkout. The production hold above
-- has already been asserted. This one rollback-only fixture simulates operator
-- activation with local gates; no change to the real release policy or app.
alter table private.businesses disable trigger guard_goldberg_handoff_activation;
update private.businesses set status='active' where id='ab960000-0000-4000-9000-000000000001';
alter table private.businesses enable trigger guard_goldberg_handoff_activation;
insert into public.business_profiles(business_id,name,address,phone) values
 ('ab960000-0000-4000-9000-000000000001','Crate-only checkout fixture','Lagos test road','08080000449');
alter table public.customers disable trigger legacy_scope_business_write;
insert into public.customers(id,name,phone,business_id,empties_deposit_required) values
 ('ab960000-0000-4000-9000-000000000050','Deposit fixture','08000000450',
 'ab960000-0000-4000-9000-000000000001',true);
alter table public.customers enable trigger legacy_scope_business_write;
update private.business_sales_gate set enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','ab960000-0000-4000-8000-000000000002',true);
do $crate_sale$
declare
 d constant uuid:='ab960000-0000-4000-9000-000000000001';
 c constant uuid:='ab960000-0000-4000-9000-000000000050';
 request uuid:=gen_random_uuid();
 product public.products%rowtype;
 day date:=(now() at time zone 'Africa/Lagos')::date;
 line jsonb; crates jsonb; bottles jsonb; sale jsonb;
begin
 select * into strict product from public.products where business_id=d and name='Goldberg';
 line:=jsonb_build_object('productId',product.id,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',12000,'half',null,'quarter',null,'bottle',null,'size',12,
    'crate',product.crate_type_id,'returnable',true,'bottleType',product.bottle_type,'stock',246),
  'cratesTaken',1,'returnedCrates',1,'returnedBottles',12);
 crates:=jsonb_build_array(jsonb_build_object('crateTypeId',product.crate_type_id,'quantity',1));
 bottles:=jsonb_build_array(jsonb_build_object('bottleType',product.bottle_type,'quantity',12));
 begin
  perform public.save_business_sale_v2(d,gen_random_uuid(),c,day,12000,'cash',
   jsonb_build_array(line||'{"returnedCrates":0,"returnedBottles":0}'),'[]','[]');
  raise exception 'Paid drink-only amount did not stop deposit-required shortage';
 exception when invalid_parameter_value then
  if sqlerrm not like '%requires an empties deposit%' then raise; end if;
 end;
 begin
  perform public.save_business_sale_v2(d,gen_random_uuid(),c,day,100,'cash',jsonb_build_array(line||
   '{"quantity":{"crates":0,"fraction":0,"bottles":1},"cratesTaken":0,"returnedCrates":0,"returnedBottles":1}'),
   '[]',jsonb_build_array(jsonb_build_object('bottleType',product.bottle_type,'quantity',1)));
  raise exception 'A loose price was manufactured';
 exception when invalid_parameter_value then
  if sqlerrm not like '%price is missing%' then raise; end if;
 end;
 if (select total_bottles from public.stock where product_id=product.id and business_id=d) is distinct from 246
 then raise exception 'Blocked checkout changed stock'; end if;
 sale:=public.save_business_sale_v2(d,request,c,day,12000,'cash',jsonb_build_array(line),crates,bottles);
 if sale is null or public.save_business_sale_v2(d,request,c,day,12000,'cash',jsonb_build_array(line),crates,bottles) is distinct from sale
 then raise exception 'Exact-empties crate-only checkout could not replay'; end if;
end;
$crate_sale$;
reset role;
do $sale_effect$
declare d constant uuid:='ab960000-0000-4000-9000-000000000001';
begin
 if (select count(*) from public.sales where business_id=d and total_amount=12000 and paid_amount=12000)<>1
  or (select sum(total_bottles) from public.stock where business_id=d)<>234
  or exists(select from public.money_owed where business_id=d)
  or exists(select from public.deposits where business_id=d)
  or exists(select from public.customer_opening_balances where business_id=d)
 then raise exception 'Unexpected sale, stock, or customer effects'; end if;
end;
$sale_effect$;
rollback;
