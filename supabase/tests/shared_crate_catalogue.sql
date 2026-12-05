begin;
insert into auth.users(id) values
 ('ab920000-0000-4000-8000-000000000001'),
 ('ab920000-0000-4000-8000-000000000002'),
 ('ab920000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab920000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab920000-0000-4000-9000-000000000001','setup'),
 ('ab920000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab920000-0000-4000-9000-000000000001','ab920000-0000-4000-8000-000000000002','active','owner'),
 ('ab920000-0000-4000-9000-000000000002','ab920000-0000-4000-8000-000000000003','active','owner');
update private.business_assortment_setup_gate set enabled=true;

do $test$
declare
 gold uuid:=(select id from product_catalogue where name='Goldberg');
 life uuid:=(select id from product_catalogue where name='Life');
 three uuid:=(select id from product_catalogue where name='33');
 star uuid:=(select id from product_catalogue where name='Star');
 radler uuid:=(select id from product_catalogue where name='Radler');
 gulder uuid:=(select id from product_catalogue where name='Gulder');
 trophy uuid:=(select id from product_catalogue where name='Trophy');
 castle uuid:=(select id from product_catalogue where name='Castle Lite');
 stout_trophy uuid:=(select id from product_catalogue where name='Trophy Stout');
 flying uuid:=(select id from product_catalogue where name='Flying Fish');
 malta uuid:=(select id from product_catalogue where name='Malta');
 small_stout uuid:=(select id from product_catalogue where name='Small Stout');
 small_ice uuid:=(select id from product_catalogue where name='Small Ice');
 big_stout uuid:=(select id from product_catalogue where name='Big Stout');
 big_ice uuid:=(select id from product_catalogue where name='Big Ice');
 orijin uuid:=(select id from product_catalogue where name='Origin');
begin
 if not private.crate_reference_full_exchange(1,gold,gulder,'nb12',
      array_fill(gold,array[10])||array[life,three])
    or not private.crate_reference_full_exchange(1,radler,gold,'nb-radler20',array_fill(radler,array[20]))
    or not private.crate_reference_full_exchange(1,trophy,flying,'ib-trophy12',
      array_fill(trophy,array[10])||array[castle,stout_trophy])
    or not private.crate_reference_full_exchange(1,flying,trophy,'ib-flying-fish20',array_fill(flying,array[20]))
    or not private.crate_reference_full_exchange(1,malta,big_stout,'gn24',
      array_fill(malta,array[22])||array[small_stout,small_ice])
    or not private.crate_reference_full_exchange(1,big_stout,malta,'gn12',array_fill(big_stout,array[12])) then
   raise exception 'A confirmed full-set exchange was denied';
 end if;
 if private.crate_reference_full_exchange(1,gold,gulder,'nb12',array_fill(gold,array[10])||array[gulder,gulder])
    or private.crate_reference_full_exchange(1,gold,gold,'nb12',array_fill(gold,array[11])||array[star])
    or private.crate_reference_full_exchange(1,trophy,flying,'ib-trophy12',array_fill(trophy,array[11])||array[flying])
    or private.crate_reference_full_exchange(1,malta,big_stout,'gn12',array_fill(malta,array[12]))
    or private.crate_reference_full_exchange(1,big_stout,orijin,'gn12',array_fill(big_stout,array[12]))
    or private.crate_reference_full_exchange(1,big_stout,malta,'gn12',array_fill(big_stout,array[11])||array[orijin])
    or private.crate_reference_full_exchange(1,big_stout,malta,'gn12',array_fill(big_stout,array[11])||array[big_ice])
    or private.crate_reference_full_exchange(1,radler,gold,'nb-radler20',array_fill(radler,array[12]))
    or private.crate_reference_full_exchange(1,trophy,gold,'ib-trophy12',array_fill(trophy,array[12]))
    or private.crate_reference_full_exchange(1,gold,gold,'nb12',array_fill(gold,array[11])||array[null::uuid]) then
   raise exception 'Incomplete, mixed, wrong-crate or cross-brewery exchange accepted';
 end if;
 if has_table_privilege('authenticated','private.crate_reference_types','INSERT')
    or has_function_privilege('anon','public.read_depot_crate_reference(uuid)','EXECUTE')
    or has_function_privilege('anon','public.add_depot_reference_drink(uuid,uuid,uuid,integer,integer,integer)','EXECUTE') then
   raise exception 'Unexpected shared reference privileges';
 end if;
 perform set_config('crate_ref_test.gold',gold::text,true);
 perform set_config('crate_ref_test.pending',life::text,true);
end;
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub','ab920000-0000-4000-8000-000000000002',true);
do $test$
declare
 a constant uuid:='ab920000-0000-4000-9000-000000000001';
 b constant uuid:='ab920000-0000-4000-9000-000000000002';
 req constant uuid:='ab920000-0000-4000-a000-000000000001';
 gold constant uuid:=current_setting('crate_ref_test.gold')::uuid;
 pending constant uuid:=current_setting('crate_ref_test.pending')::uuid;
 saved uuid;
begin
 perform set_config('crate_ref_test.shared',public.read_depot_crate_reference(a)::text,true);
 begin perform public.read_depot_crate_reference(b);
   raise exception 'Foreign depot read';
 exception when insufficient_privilege then null; end;
 begin perform public.add_depot_reference_drink(b,req,gold,1,10000,500);
   raise exception 'Foreign setup write';
 exception when insufficient_privilege then null; end;
 begin perform public.add_depot_reference_drink(a,req,pending,1,10000,500);
   raise exception 'Pending mapping enabled pricing';
 exception when invalid_parameter_value then null; end;
 begin perform public.add_depot_reference_drink(a,req,gold,2,10000,500);
   raise exception 'Stale/future mapping version used';
 exception when invalid_parameter_value then null; end;
 begin perform public.add_depot_reference_drink(a,req,gold,1,10001,500);
   raise exception 'Invalid price saved';
 exception when invalid_parameter_value then null; end;
 saved:=public.add_depot_reference_drink(a,req,gold,1,10000,500);
 if saved is null or saved<>public.add_depot_reference_drink(a,req,gold,1,10000,500) then
   raise exception 'Exact retry did not return same drink';
 end if;
end;
$test$;
select set_config('request.jwt.claim.sub','ab920000-0000-4000-8000-000000000003',true);
do $test$
declare b constant uuid:='ab920000-0000-4000-9000-000000000002';
begin
 if public.read_depot_crate_reference(b)::text<>current_setting('crate_ref_test.shared') then
   raise exception 'Different business did not inherit the same central reference';
 end if;
 perform public.add_depot_reference_drink(b,'ab920000-0000-4000-a000-000000000001',
  current_setting('crate_ref_test.gold')::uuid,1,11000,null);
end;
$test$;
reset role;
do $test$
begin
 if (select count(distinct crate_type_id) from private.depot_crate_reference_links)<>2
    or (select count(*) from public.products where business_id in
      ('ab920000-0000-4000-9000-000000000001','ab920000-0000-4000-9000-000000000002'))<>2
    or (select count(*) from public.products where bottles_per_crate=12 and bottle_type='Goldberg'
       and full_crate_price in (10000,11000))<>2
    or (select count(*) from private.depot_drink_reference_links where version=1)<>2
    or exists(select 1 from public.stock)
    or exists(select 1 from public.sales)
    or exists(select 1 from private.business_sales_gate where enabled) then
   raise exception 'Setup duplicated a record, used the wrong pack, provisioned stock or touched sales';
 end if;
end;
$test$;
rollback;
