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

select set_config('preprice_test.gold',(select id::text from public.product_catalogue where name='Goldberg'),true);
select set_config('preprice_test.other',(select id::text from public.product_catalogue where name='Goldberg Black'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
do $test$
declare
 a constant uuid:='ab940000-0000-4000-9000-000000000001'; b constant uuid:='ab940000-0000-4000-9000-000000000002';
 gold constant uuid:=current_setting('preprice_test.gold')::uuid;
 other constant uuid:=current_setting('preprice_test.other')::uuid;
begin
 if public.read_depot_preprice_opening(a)->>'step' is distinct from 'drink'
    or public.read_depot_preprice_opening(b) is not null then
  raise exception 'No-depot-crates eligibility or owner isolation failed';
 end if;
 begin perform public.save_depot_preprice_opening(b,gold,'drink',0,13);
  raise exception 'Another depot could save'; exception when insufficient_privilege then null; end;
 begin perform public.save_depot_preprice_opening(a,other,'drink',0,13);
  raise exception 'Goldberg Black was accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.save_depot_preprice_opening(a,gold,'price',12000,null);
  raise exception 'Price was accepted before counts'; exception when invalid_parameter_value then null; end;
 if public.save_depot_preprice_opening(a,gold,'drink',0,13)->>'step' is distinct from 'empties'
    or public.read_depot_preprice_opening(a)->>'looseBottles' is distinct from '13' then
  raise exception 'Did not save the actual 13 loose bottles before pricing';
 end if;
 begin perform public.save_depot_preprice_opening(a,gold,'drink',1,1);
  raise exception 'Same-total different split overwrote the count'; exception when invalid_parameter_value then null; end;
 if public.save_depot_preprice_opening(a,gold,'empties',0,5)->>'step' is distinct from 'price'
    or public.read_depot_preprice_opening(a)->>'emptyCrates' is distinct from '0' then
  raise exception 'Zero crates and five empty bottles were not saved';
 end if;
 begin perform public.save_depot_preprice_opening(a,gold,'price',12001,null);
  raise exception 'Invalid price finalized the opening'; exception when invalid_parameter_value then null; end;
 if public.preview_business_opening_readiness(a)->>'technicalChecklistComplete' is distinct from 'false' then
  raise exception 'The pending opening looked ready to activate';
 end if;
end;
$test$;
reset role;
do $test$
begin
 if exists(select 1 from public.products) or exists(select 1 from public.stock)
    or exists(select 1 from public.crate_types) or exists(select 1 from public.empty_crate_stock)
    or exists(select 1 from public.empty_bottle_stock) or exists(select 1 from public.sales) then
  raise exception 'Capturing observations wrote operational records';
 end if;
end;
$test$;

-- A reference release change stops finalization without altering observations.
savepoint stale_mapping;
insert into private.crate_reference_releases(version) values(2);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
do $test$
declare a constant uuid:='ab940000-0000-4000-9000-000000000001';
begin
 if public.read_depot_preprice_opening(a)->>'step' is distinct from 'packaging' then
  raise exception 'Stale draft did not show the packaging blocker';
 end if;
 begin perform public.save_depot_preprice_opening(a,current_setting('preprice_test.gold')::uuid,'price',12000,null);
  raise exception 'Unverified release finalized'; exception when invalid_parameter_value then null; end;
end;
$test$;
reset role;
rollback to stale_mapping;

set local role authenticated;
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
do $test$
declare a constant uuid:='ab940000-0000-4000-9000-000000000001';
gold constant uuid:=current_setting('preprice_test.gold')::uuid;
begin
 if public.save_depot_preprice_opening(a,gold,'price',12000,null)->>'step' is distinct from 'done'
    or public.save_depot_preprice_opening(a,gold,'price',12000,null)->>'step' is distinct from 'done' then
  raise exception 'Pricing and exact replay failed';
 end if;
end;
$test$;
reset role;
do $test$
begin
 if (select count(*) from public.products where bottles_per_crate=12 and full_crate_price=12000)<>1
    or (select count(*) from public.stock where total_bottles=13)<>1
    or (select count(*) from private.business_product_stock_counts where crates=0 and loose_bottles=13)<>1
    or (select count(*) from public.empty_crate_stock where quantity=0)<>1
    or (select count(*) from public.empty_bottle_stock where quantity=5 and bottle_type='Goldberg')<>1
    or (select count(*) from private.business_physical_opening_lines)<>3
    or exists(select 1 from public.sales)
    or exists(select 1 from private.business_sales_gate where enabled) then
  raise exception 'Opening did not finalize exactly once or touched sales';
 end if;
end;
$test$;
rollback;
