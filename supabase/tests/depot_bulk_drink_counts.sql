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
select set_config('bulk.black',(select id::text from public.product_catalogue where name='Goldberg Black'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab940000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab940000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;
do $test$
declare a constant uuid:='ab940000-0000-4000-9000-000000000001'; b constant uuid:='ab940000-0000-4000-9000-000000000002';
 gold constant text:=current_setting('bulk.gold');
 three constant text:=current_setting('bulk.three');
 life constant text:=current_setting('bulk.life');
 trophy constant text:=current_setting('bulk.trophy');
 malta constant text:=current_setting('bulk.malta');
 black constant text:=current_setting('bulk.black');
 batch jsonb:=jsonb_build_array(jsonb_build_object('id',three,'full',2,'loose',1),jsonb_build_object('id',life,'full',0,'loose',13));
 result jsonb;
begin
 if not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(a)) x
   where x->>'catalogueId'=gold and x->>'fullCrates'='20' and x->>'looseBottles'='6') then
  raise exception 'Existing Goldberg split missing from new list';
 end if;
 begin perform public.save_depot_preprice_opening(a,gold::uuid,'empties',0,3);
   raise exception 'Old drink-specific empties still writable'; exception when insufficient_privilege then null; end;
 if not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(a)) x
   where x->>'catalogueId'=trophy and x->>'pockets'='12')
   or not exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(a)) x
   where x->>'catalogueId'=malta and x->>'pockets'='24') then
  raise exception 'Known brewery mappings not shown';
 end if;
 begin perform public.save_depot_bulk_drink_counts(a,batch||jsonb_build_array(jsonb_build_object('id',black,'full',1,'loose',0)));
   raise exception 'Unverified sibling was counted'; exception when invalid_parameter_value then null; end;
 if exists(select 1 from jsonb_array_elements(public.read_depot_bulk_drink_counts(a)) x
   where x->>'catalogueId'=life and x->'fullCrates'<>'null') then
   raise exception 'Rejected batch partially wrote counts';
 end if;
 batch:=batch||jsonb_build_array(jsonb_build_object('id',black,'full',null,'loose',0));
 result:=public.save_depot_bulk_drink_counts(a,batch);
 if not exists(select 1 from jsonb_array_elements(result) x where x->>'catalogueId'=black
   and x->'pockets'='null' and x->'fullCrates'='null' and x->>'looseBottles'='0') then
   raise exception 'Unmapped observation did not keep zero bottles without a crate assumption';
 end if;
 begin perform public.save_depot_bulk_drink_counts(a,jsonb_build_array(jsonb_build_object('id',black,'full',null,'loose',1)));
   raise exception 'Saved bottle-only observation overwritten'; exception when invalid_parameter_value then null; end;
 begin perform public.save_depot_bulk_drink_counts(a,jsonb_build_array(jsonb_build_object('id','ee000000-0000-4000-8000-000000000001','full',null,'loose',1)));
   raise exception 'Unknown catalogue drink accepted'; exception when invalid_parameter_value then null; end;
 if result is distinct from public.save_depot_bulk_drink_counts(a,batch)
    or not exists(select 1 from jsonb_array_elements(result) x where x->>'catalogueId'=life and x->>'fullCrates'='0' and x->>'looseBottles'='13') then
   raise exception 'Batch was not exact and idempotent';
 end if;
 begin perform public.save_depot_bulk_drink_counts(a,jsonb_build_array(jsonb_build_object('id',life,'full',1,'loose',1)));
   raise exception 'Equal-total split change overwritten'; exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_depot_bulk_drink_counts(a) is not null or public.read_depot_bulk_drink_counts(b) is not null then
   raise exception 'Unselected or foreign owner read bulk count';
 end if;
 begin perform public.save_depot_bulk_drink_counts(b,batch);
   raise exception 'Other depot could write'; exception when insufficient_privilege then null; end;
end;
$test$;
reset role;
do $test$
begin
 if (select count(*) from private.depot_bulk_drink_counts)<>3
    or (select count(*) from private.depot_preprice_opening where full_crates=20 and loose_bottles=6 and empty_crates is null and product_id is null)<>1
    or exists(select 1 from public.products) or exists(select 1 from public.stock)
    or exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.empty_bottle_stock)
    or exists(select 1 from public.sales) then
  raise exception 'Unexpected physical stock, price, empties or sale mutations';
 end if;
end;
$test$;
rollback;
