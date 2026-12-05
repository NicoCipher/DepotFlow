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
do $pack_test$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 rows jsonb;
 gulder uuid:=(select id from public.product_catalogue where name='Gulder');
 can uuid:=(select id from public.product_catalogue where name='Amstel Can');
 pet uuid:=(select id from public.product_catalogue where name='Maltina PET 50cl');
 black uuid:=(select id from public.product_catalogue where name='Goldberg Black');
 gold uuid:=(select id from public.product_catalogue where name='Goldberg');
 ice uuid:=(select id from public.product_catalogue where name='Ice Black');
 batch jsonb:=jsonb_build_array(
  jsonb_build_object('id',gulder,'full',2,'loose',1,'packKind','crate','packSize',12),
  jsonb_build_object('id',can,'full',1,'loose',2,'packKind','carton_cans','packSize',24),
  jsonb_build_object('id',pet,'full',0,'loose',0,'packKind','pack_bottles','packSize',12));
begin
 rows:=public.read_depot_bulk_drink_counts(depot);
 if not exists(select 1 from jsonb_array_elements(rows) x where x->>'catalogueId'=gold::text
  and x->>'pockets'='12' and x->>'fullCrates'='20' and not (x->>'needsMappingReview')::boolean)
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'catalogueId'=black::text
  and x->>'looseBottles'='9' and x->'fullCrates'='null' and x->'pockets'='null')
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'catalogueId'=ice::text
  and x->'pockets'='null') then
  raise exception 'Existing counts or unresolved pack changed';
 end if;
 begin
  perform public.save_depot_bulk_drink_counts(depot,batch||
    jsonb_build_array(jsonb_build_object('id',black,'full',1,'loose',0,'packKind','crate','packSize',20)));
  raise exception 'Old individual count overwritten';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_set(batch->0,'{packSize}','20')));
  raise exception 'Stale crate size accepted';
 exception when invalid_parameter_value then null; end;
 rows:=public.save_depot_bulk_drink_counts(depot,batch);
 if rows is distinct from public.save_depot_bulk_drink_counts(depot,batch)
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'catalogueId'=can::text
     and x->>'countPackKind'='carton_cans' and x->>'fullCrates'='1' and x->>'looseBottles'='2')
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'catalogueId'=pet::text
     and x->>'fullCrates'='0' and x->>'looseBottles'='0') then
  raise exception 'Pack count or its idempotent replay broken';
 end if;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_depot_bulk_drink_counts(depot) is not null then raise exception 'Cross-depot read'; end if;
end;
$pack_test$;
reset role;
do $nothing_posted$
begin
 if (select count(*) from private.depot_bulk_drink_counts)<>4
  or exists(select 1 from public.products) or exists(select 1 from public.stock)
  or exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.sales)
  or exists(select 1 from private.business_sales_gate where enabled) then raise exception 'Operational data changed'; end if;
end;
$nothing_posted$;
rollback;
