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
select set_config('returns.medium_heineken',(select id::text from public.product_catalogue where name='Medium Heineken' and manufacturer='NB'),true);
set local role authenticated;
do $crate_options$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 heineken text:='bottle:'||current_setting('returns.medium_heineken',true);
 options jsonb; baseline jsonb; added jsonb; actual jsonb; rev uuid;
begin
 options:=public.read_depot_opening_returns(depot)->'options';
 if (select count(*) from jsonb_array_elements(options) o where o->>'brewery'='NB' and o->>'kind'='crate'
  and o->>'key' in ('crate:nb-medium-heineken20','crate:nb-small-legend24','crate:nb-general24','crate:nb-radler20','crate:nb-amstel24'))<>5
 then raise exception 'An exact crate choice was lost or duplicated'; end if;
 if not exists(select 1 from jsonb_array_elements(options) o where o->>'brewery'='NB' and o->>'key'=heineken)
 then raise exception 'Independent loose bottle option was lost'; end if;
 baseline:='{"NB":{"complete:nb":3,"crate:nb-radler20":1},"IB":{},"GN":{}}';
 actual:=public.save_depot_opening_returns(depot,1,null,baseline);
 rev:=(actual->>'revision')::uuid;
 added:=jsonb_set(baseline,'{NB}',(baseline->'NB')||jsonb_build_object('crate:nb-medium-heineken20',1,
   'crate:nb-small-legend24',1,'crate:nb-general24',1,'crate:nb-amstel24',2,heineken,16));
 actual:=public.save_depot_opening_returns(depot,1,rev,added);
 if actual->'counts' is distinct from added then raise exception 'Distinct crates and loose bottles did not round-trip'; end if;
 begin
  perform public.save_depot_opening_returns(depot,1,(actual->>'revision')::uuid,
    '{"NB":{"bottle:nb-small-legend24":16},"IB":{},"GN":{}}');
  raise exception 'Physical crate definition fabricated a bottle mapping';
 exception when invalid_parameter_value then null; end;
end;
$crate_options$;
reset role;
do $unposted$
begin
 if exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.empty_bottle_stock)
 or exists(select 1 from public.stock) or exists(select 1 from public.sales)
 or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6 and empty_crates is null)
 or has_function_privilege('authenticated','private.opening_return_options(integer)','EXECUTE')
 then raise exception 'Observation wrote operational data or widened access'; end if;
end;
$unposted$;
rollback;
