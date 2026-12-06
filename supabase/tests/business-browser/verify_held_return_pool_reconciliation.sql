-- Disposable DB test. All rows and gate settings roll back.
begin;
insert into auth.users(id) values
 ('ab970000-0000-4000-8000-000000000001'),
 ('ab970000-0000-4000-8000-000000000002'),
 ('ab970000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab970000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab970000-0000-4000-9000-000000000001','setup'),('ab970000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab970000-0000-4000-9000-000000000001','ab970000-0000-4000-8000-000000000002','active','owner'),
 ('ab970000-0000-4000-9000-000000000002','ab970000-0000-4000-8000-000000000003','active','owner');
do $off$
begin
 if exists(select 1 from private.depot_preprice_gate where enabled) then
  raise exception 'New guided opening must default off';
 end if;
end;
$off$;
do $pilot$ begin
 if exists(select 1 from information_schema.columns where table_schema='private' and table_name='depot_preprice_gate' and column_name='pilot_business_id') then
  execute 'update private.depot_preprice_gate set enabled=true,pilot_business_id=''ab970000-0000-4000-9000-000000000001''';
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
select set_config('bulk.star',(select id::text from public.product_catalogue where name='Star'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab970000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab970000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab970000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;
-- This fixture assumes disposable SQL was installed, but no depot opted in.
do $$ begin
 perform public.read_held_return_pool('ab970000-0000-4000-9000-000000000001');
 raise exception 'Unenrolled depot read the held pool';
exception when insufficient_privilege then null;
end $$;
reset role;
insert into private.held_return_pool_gate values('ab970000-0000-4000-9000-000000000001',true);
set local role authenticated;
do $observe$
declare d constant uuid:='ab970000-0000-4000-9000-000000000001';
begin
 perform public.save_opening_brewery_empties(d,'[{"brewery":"NB","quantity":17}]');
 if public.read_held_return_pool(d)->>'sourceRevision' is not null then raise exception 'Old generic totals treated as detailed sets'; end if;
 perform public.save_depot_opening_returns(d,1,null,jsonb_build_object(
   'NB',jsonb_build_object('complete:nb',4,'crate:nb12',3,'bottle:'||current_setting('bulk.gold'),7),'IB','{}'::jsonb));
end;
$observe$;
reset role;
-- Verify positive mixed composition only with explicitly synthetic known fit.
-- Star uses the same crate but a different group; never count it as a fit.
update private.crate_reference_drinks set setup_ready=true,bottle_size='fixture-only'
 where catalogue_id in (current_setting('bulk.life')::uuid,current_setting('bulk.star')::uuid);
set local role authenticated;
do $sort$
declare d constant uuid:='ab970000-0000-4000-9000-000000000001';
 rev uuid; before_json jsonb; a jsonb; z jsonb; lots jsonb;
 gold text:=current_setting('bulk.gold'); life text:=current_setting('bulk.life'); star text:=current_setting('bulk.star');
 req constant uuid:='ab970000-0000-4000-8000-000000000011';
begin
 before_json:=public.read_held_return_pool(d);
 rev:=(before_json->>'sourceRevision')::uuid;
 if before_json#>'{breweries,0,observedComplete}' is distinct from 'null'::jsonb
  or before_json#>'{breweries,1,observedComplete}' is distinct from '0'::jsonb
  or before_json#>'{breweries,2,observedComplete}' is distinct from '4'::jsonb
 then raise exception 'Conflated uncounted, checked zero or grouped counts'; end if;
 begin
  perform public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','nb12',1,jsonb_build_object(gold,10,star,2));
  raise exception 'Physical crate size was mistaken for compatible bottles';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','ib-trophy12',1,jsonb_build_object(gold,12));
  raise exception 'Cross-brewery crate accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','nb12',1,jsonb_build_object(gold,11));
  raise exception 'Incomplete set accepted';
 exception when invalid_parameter_value then null; end;
 a:=public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','nb12',2,jsonb_build_object(gold,10,life,2));
 z:=public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','nb12',2,jsonb_build_object(life,2,gold,10));
 if a is distinct from z or a->>'remainingComplete' is distinct from '2' then raise exception 'Retry did not recover original result'; end if;
 begin
  perform public.record_held_return_pool_sort(d,rev,req,'LOT-01','NB','nb12',1,jsonb_build_object(gold,12));
  raise exception 'Same request ID allowed different observation';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,gen_random_uuid(),'LOT-01','NB','nb12',1,jsonb_build_object(gold,12));
  raise exception 'Same physical lot got counted twice under different request IDs';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,gen_random_uuid(),'LOT-02','NB','nb12',3,jsonb_build_object(gold,12));
  raise exception 'Reconciliation overclaimed the unclassified brewery total';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,gen_random_uuid(),'LOT-IB','IB','ib-trophy12',1,jsonb_build_object(gold,12));
  raise exception 'Checked zero pool accepted a claim';
 exception when invalid_parameter_value then null; end;
 lots:=public.read_held_return_pool(d);
 if lots->'originalObservation' is distinct from before_json->'originalObservation'
  or lots#>'{breweries,2,unclassifiedComplete}' is distinct from '2'::jsonb
  or lots#>'{classifiedLots,0,bottlesPerSet}' is distinct from jsonb_build_object(gold,10,life,2)
  or lots->>'operationalPosting' is distinct from 'false'
 then raise exception 'Typed extras, exact bottles or unresolved pools were lost'; end if;
 perform public.save_depot_opening_returns(d,1,rev,
   (before_json->'originalObservation')||'{"GN":{}}'::jsonb);
 if public.read_held_return_pool(d)->>'needsReassessment' is distinct from 'true'
 then raise exception 'Changed source not flagged'; end if;
 begin
  perform public.record_held_return_pool_sort(d,(public.read_depot_opening_returns(d)->>'revision')::uuid,
    gen_random_uuid(),'LOT-02','NB','nb12',1,jsonb_build_object(gold,12));
  raise exception 'New source revision discarded prior claims';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub','ab970000-0000-4000-8000-000000000003',true);
 begin
  perform public.read_held_return_pool(d);
  raise exception 'Wrong owner saw held observation';
 exception when insufficient_privilege then null; end;
 begin
  perform public.record_held_return_pool_sort(d,rev,gen_random_uuid(),'WRONG','NB','nb12',1,jsonb_build_object(gold,12));
  raise exception 'Wrong owner wrote a lot';
 exception when insufficient_privilege then null; end;
end;
$sort$;
reset role;
do $no_post$
begin
 if (select count(*) from private.held_return_pool_claims)<>1
  or exists(select from public.empty_crate_stock) or exists(select from public.empty_bottle_stock)
  or exists(select from public.sales) or exists(select from private.business_physical_opening_lines)
  or exists(select from private.business_sales_gate where enabled)
  or has_table_privilege('authenticated','private.held_return_pool_claims','INSERT')
  or has_function_privilege('anon','public.read_held_return_pool(uuid)','EXECUTE')
 then raise exception 'Held reconciliation wrote operational records or leaked privileges'; end if;
end;
$no_post$;
rollback;
