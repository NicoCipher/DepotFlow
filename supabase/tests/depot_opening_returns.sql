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
do $returns$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 gold text:='bottle:'||current_setting('bulk.gold');
 data jsonb; payload jsonb;
begin
 perform public.save_opening_brewery_empties(depot,'[{"brewery":"NB","quantity":17}]');
 data:=public.read_depot_opening_returns(depot);
 if data->'counts' is distinct from '{}'::jsonb or data->>'legacyNeedsRecount' is distinct from 'true'
 then raise exception 'Legacy totals were treated as detailed returns'; end if;
 payload:=jsonb_build_object('NB',jsonb_build_object('complete:nb',2,'crate:nb12',1,'crate:nb-radler20',1,gold,6),'IB','{}'::jsonb);
 data:=public.save_depot_opening_returns(depot,1,null,payload);
 if data->'counts' is distinct from payload or data->>'revision' is null then raise exception 'Return save failed'; end if;
 begin
  perform public.save_depot_opening_returns(depot,1,null,payload);
  raise exception 'Stale revision accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.save_depot_opening_returns(depot,1,(data->>'revision')::uuid,jsonb_build_object('GN',jsonb_build_object(gold,6)));
  raise exception 'Wrong brewery accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_depot_opening_returns(depot,1,(data->>'revision')::uuid,'{"NB":{"crate:nb12":1.5},"IB":{}}');
  raise exception 'Fractional crates accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_depot_opening_returns(depot,1,(data->>'revision')::uuid,
   jsonb_build_object('NB',jsonb_build_object('complete:'||current_setting('bulk.gold'),6),'IB','{}'::jsonb));
  raise exception 'Per-drink complete return accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_depot_opening_returns(depot,1,(data->>'revision')::uuid,'{"NB":{"complete:ib":2},"IB":{}}');
  raise exception 'Wrong brewery complete return accepted';
 exception when invalid_parameter_value then null; end;
 if public.read_depot_opening_returns(depot)->'counts' is distinct from payload then raise exception 'Invalid write changed counts'; end if;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_depot_opening_returns(depot) is not null then raise exception 'Other depot read accepted'; end if;
 begin
  perform public.save_depot_opening_returns(depot,1,null,payload);
  raise exception 'Other depot write accepted';
 exception when insufficient_privilege then null; end;
end;
$returns$;
reset role;
do $unposted$
begin
 if not exists(select 1 from private.depot_opening_brewery_empties where brewery='NB' and quantity=17)
 or exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.empty_bottle_stock)
 or exists(select 1 from public.stock) or exists(select 1 from public.sales)
 or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6 and empty_crates is null)
 or has_table_privilege('authenticated','private.depot_opening_returns','INSERT')
 or has_function_privilege('anon','public.save_depot_opening_returns(uuid,integer,uuid,jsonb)','EXECUTE')
 then raise exception 'Return count changed operational state or leaked privileges'; end if;
end;
$unposted$;
rollback;
