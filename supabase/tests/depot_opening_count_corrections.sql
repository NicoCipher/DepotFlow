-- Disposable DB test. All rows and gate settings roll back.
begin;
insert into auth.users(id) values
 ('ab940000-0000-4000-8000-000000000001'),
 ('ab940000-0000-4000-8000-000000000002'),
 ('ab940000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab940000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab940000-0000-4000-9000-000000000001','setup'),('ab940000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab940000-0000-4000-9000-000000000001','ab940000-0000-4000-8000-000000000002','active','owner'),
 ('ab940000-0000-4000-9000-000000000002','ab940000-0000-4000-8000-000000000003','active','owner');
do $off$
begin
 if exists(select 1 from private.depot_preprice_gate where enabled) then
  raise exception 'New guided opening must default off';
 end if;
end;
$off$;
update private.depot_preprice_gate set enabled=true;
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
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab940000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab940000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;

reset role;
-- A saved pre-mapping total must not silently become a crate count.
insert into private.depot_bulk_drink_counts(business_id,catalogue_id,loose_bottles,counted_by)
select 'ab940000-0000-4000-9000-000000000001',id,9,'ab940000-0000-4000-8000-000000000002'
from public.product_catalogue where name='Goldberg Black';
set local role authenticated;

do $correction$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 gold uuid:=(select id from public.product_catalogue where name='Goldberg');
 can uuid:=(select id from public.product_catalogue where name='Amstel Can');
 black uuid:=(select id from public.product_catalogue where name='Goldberg Black');
 initial uuid;
 corrected uuid;
 result jsonb;
begin
 select (x->>'editRevision')::uuid into initial from jsonb_array_elements(public.read_depot_bulk_drink_counts(depot)) x
  where x->>'catalogueId'=gold::text;
 corrected:=(public.correct_depot_bulk_drink_count(depot,gold,initial,18,7)->>'editRevision')::uuid;
 if corrected is null or corrected=initial then raise exception 'No new correction revision'; end if;
 begin
  perform public.correct_depot_bulk_drink_count(depot,gold,initial,2,3);
  raise exception 'Stale correction succeeded';
 exception when serialization_failure then null; end;
 begin
  perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_build_object('id',gold,'full',20,'loose',6)));
  raise exception 'Initial-save path bypassed correction tracking';
 exception when invalid_parameter_value then null; end;
 if (public.correct_depot_bulk_drink_count(depot,gold,corrected,18,7)->>'editRevision')::uuid<>corrected then
  raise exception 'No-op changed revision';
 end if;
 result:=public.save_depot_bulk_drink_counts(depot,jsonb_build_array(
  jsonb_build_object('id',can,'full',2,'loose',0,'packKind','carton_cans','packSize',24)));
 select (x->>'editRevision')::uuid into initial from jsonb_array_elements(result) x where x->>'catalogueId'=can::text;
 perform public.correct_depot_bulk_drink_count(depot,can,initial,3,4);
 perform public.correct_depot_bulk_drink_count(depot,black,black,null,0);
 begin
  perform public.correct_depot_bulk_drink_count(depot,gold,corrected,null,3);
  raise exception 'Changed count representation';
 exception when invalid_parameter_value then null; end;
 if not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(depot)) x
    where x->>'catalogueId'=gold::text and x->>'fullCrates'='18' and x->>'looseBottles'='7')
    or not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(depot)) x
    where x->>'catalogueId'=can::text and x->>'countPackKind'='carton_cans' and x->>'fullCrates'='3')
    or not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(depot)) x
    where x->>'catalogueId'=black::text and x->'fullCrates'='null' and x->>'looseBottles'='0') then
  raise exception 'Corrected count or original format lost';
 end if;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 begin
  perform public.correct_depot_bulk_drink_count(depot,gold,corrected,1,1);
  raise exception 'Cross-depot correction succeeded';
 exception when insufficient_privilege then null; end;
end;
$correction$;
reset role;
do $original$
begin
 if (select count(*) from private.depot_opening_count_corrections)<>3
  or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6
    and empty_crates is null and empty_bottles is null and product_id is null)
  or exists(select 1 from public.products) or exists(select 1 from public.stock)
  or exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.sales) then
  raise exception 'Original records or operational inventory changed';
 end if;
end;
$original$;
rollback;
