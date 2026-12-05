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
do $price$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 gold uuid:=current_setting('bulk.gold')::uuid;
 three uuid:=current_setting('bulk.three')::uuid;
 sel uuid; p jsonb; row jsonb; gold_line jsonb; three_line jsonb;
begin
 if public.read_depot_opening_price_drafts(depot) is not null then raise exception 'Pricing unlocked early'; end if;
 perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_build_object('id',three,'full',1,'loose',0)));
 sel:=(public.save_depot_opening_drink_selection(depot,null,array[gold,three])->>'revision')::uuid;
 if public.read_depot_opening_price_drafts(depot) is not null then raise exception 'Pricing before returns complete'; end if;
 perform public.save_depot_opening_returns(depot,1,null,'{"NB":{},"IB":{},"GN":{}}');
 p:=public.read_depot_opening_price_drafts(depot);
 select x into row from jsonb_array_elements(p->'rows') x where x->>'id'=gold::text;
 if row is null or row->>'units' is distinct from '12' or row->>'selling' is not null then raise exception 'Wrong opening price preview'; end if;
 gold_line:=jsonb_build_object('id',gold,'revision',null,'kind','crate','units',12,'cost',11013,'selling',12000,'loose',1100);
 three_line:=jsonb_build_object('id',three,'revision',null,'kind','crate','units',12,'cost',null,'selling',10000,'loose',null);
 p:=public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(gold_line));
 select x into row from jsonb_array_elements(p->'rows') x where x->>'id'=gold::text;
 if row->>'cost' is distinct from '11013' or row->>'selling' is distinct from '12000' or row->>'loose' is distinct from '1100'
 then raise exception 'Price inputs lost'; end if;
 begin
  perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(three_line,gold_line));
  raise exception 'Stale draft accepted';
 exception when serialization_failure then null; end;
 if exists(select 1 from jsonb_array_elements(public.read_depot_opening_price_drafts(depot)->'rows') x where x->>'id'=three::text and x->>'selling' is not null)
 then raise exception 'Stale batch partially saved'; end if;
 gold_line:=gold_line||jsonb_build_object('revision',row->>'revision','cost',null,'selling',12300,'loose',null);
 begin
  perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(gold_line||'{"units":20}'::jsonb));
  raise exception 'Forged pack accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(gold_line||'{"selling":12301}'::jsonb));
  raise exception 'Unusable price step accepted';
 exception when invalid_parameter_value then null; end;
 if public.read_depot_bulk_drink_counts(depot) is null or public.read_depot_opening_returns(depot) is null
 then raise exception 'First price hid previous setup stages'; end if;
 p:=public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(gold_line,three_line));
 if (select count(*) from jsonb_array_elements(p->'rows') x where x->>'selling' is not null)<>2 then raise exception 'Batch not saved'; end if;
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_depot_opening_price_drafts(depot) is not null then raise exception 'Other owner read pricing'; end if;
 begin
  perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(gold_line));
  raise exception 'Other owner saved pricing';
 exception when insufficient_privilege then null; end;
end;
$price$;
reset role;
do $unposted$
begin
 if (select count(*) from private.depot_opening_price_drafts where cost is null and loose_selling is null and selling=12300)<>1
 or exists(select 1 from public.stock) or exists(select 1 from public.sales) or exists(select 1 from public.empty_crate_stock)
 or exists(select 1 from public.products where business_id='ab940000-0000-4000-9000-000000000001')
 or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6 and empty_crates is null)
 or has_table_privilege('authenticated','private.depot_opening_price_drafts','INSERT')
 or has_function_privilege('anon','public.save_depot_opening_price_drafts(uuid,uuid,jsonb)','EXECUTE')
 then raise exception 'Draft changed unrelated state or broadened permissions'; end if;
end;
$unposted$;
rollback;
