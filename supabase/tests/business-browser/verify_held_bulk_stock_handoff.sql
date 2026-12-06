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
  jsonb_build_object('id',a,'revision',null,'kind','crate','units',12,'cost',8600,'selling',12000,'loose',1100),
  jsonb_build_object('id',b,'revision',null,'kind','crate','units',12,'cost',null,'selling',10000,'loose',1000)
 ));
 if public.rehearse_depot_bulk_stock(d,null)->>'state' is distinct from 'blocked'
  or public.rehearse_depot_bulk_stock(d,repeat('0',64))->>'state' is distinct from 'blocked'
 then raise exception 'The count-only reference was treated as approved'; end if;
end;
$prepare$;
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
-- Inject a second-write failure to prove the whole batch is atomic, not
-- merely idempotent per drink.
create function private.test_held_fail_second_stock() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if exists(select from public.stock where business_id=new.business_id) then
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
  or exists(select from public.sales where business_id=d)
  or exists(select from public.empty_crate_stock where business_id=d)
 then raise exception 'Shared crate, checked zero or ledger separation failed'; end if;
 begin
  update private.businesses set status='active' where id=d;
  raise exception 'Held batch activated';
 exception when insufficient_privilege then null; end;
end;
$final$;
rollback;
