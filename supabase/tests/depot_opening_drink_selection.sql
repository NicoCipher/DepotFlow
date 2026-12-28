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
do $pilot$ begin
 if exists(select 1 from information_schema.columns where table_schema='private' and table_name='depot_preprice_gate' and column_name='pilot_business_id') then
  execute 'update private.depot_preprice_gate set enabled=true,pilot_business_id=''ab940000-0000-4000-9000-000000000001''';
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
select set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab940000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab940000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;
do $selection$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 gold uuid:=current_setting('bulk.gold')::uuid;
 three uuid:=current_setting('bulk.three')::uuid; result jsonb;
begin
 if public.read_depot_opening_drink_selection(depot) is distinct from '{"ids":[],"revision":null}'::jsonb
  then raise exception 'Existing counts were treated as confirmation'; end if;
 result:=public.save_depot_opening_drink_selection(depot,null,array[gold,three]);
 if not(result->'ids' ? gold::text and result->'ids' ? three::text) or result->>'revision' is null
  then raise exception 'Shared choices were not saved'; end if;
 begin
  perform public.save_depot_opening_drink_selection(depot,null,array[three]);
  raise exception 'Stale write accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.save_depot_opening_drink_selection(depot,(result->>'revision')::uuid,array[gold,gold]);
  raise exception 'Duplicate choice accepted';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_depot_opening_drink_selection(depot) is not null then raise exception 'Other depot read'; end if;
 begin
  perform public.save_depot_opening_drink_selection(depot,null,array[gold]);
  raise exception 'Other depot write';
 exception when insufficient_privilege then null; end;
end;
$selection$;
reset role;
do $unposted$
begin
 if exists(select 1 from public.stock) or exists(select 1 from public.sales)
 or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6)
 or has_table_privilege('authenticated','private.depot_opening_drink_selection','INSERT')
 then raise exception 'Selection altered stored counts or leaked permissions'; end if;
end;
$unposted$;
rollback;
