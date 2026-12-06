-- Disposable DB test. All rows and gate settings roll back.
begin;
insert into auth.users(id) values
 ('ab950000-0000-4000-8000-000000000001'),
 ('ab950000-0000-4000-8000-000000000002'),
 ('ab950000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab950000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab950000-0000-4000-9000-000000000001','setup'),('ab950000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab950000-0000-4000-9000-000000000001','ab950000-0000-4000-8000-000000000002','active','owner'),
 ('ab950000-0000-4000-9000-000000000002','ab950000-0000-4000-8000-000000000003','active','owner');
do $off$
begin
 if exists(select 1 from private.depot_preprice_gate where enabled) then
  raise exception 'New guided opening must default off';
 end if;
end;
$off$;
do $pilot$ begin
 if exists(select 1 from information_schema.columns where table_schema='private' and table_name='depot_preprice_gate' and column_name='pilot_business_id') then
  execute 'update private.depot_preprice_gate set enabled=true,pilot_business_id=''ab950000-0000-4000-9000-000000000001''';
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
select set_config('request.jwt.claim.sub','ab950000-0000-4000-8000-000000000002',true);
select public.save_depot_preprice_opening('ab950000-0000-4000-9000-000000000001',
 current_setting('bulk.gold')::uuid,'drink',20,6);
reset role;
update private.depot_bulk_drink_gate set business_id='ab950000-0000-4000-9000-000000000001',enabled=true;
set local role authenticated;
do $handoff$
declare
 depot constant uuid:='ab950000-0000-4000-9000-000000000001';
 gold uuid:=current_setting('bulk.gold')::uuid;
 three uuid:=current_setting('bulk.three')::uuid;
 sel uuid; original text; now_token text; posted jsonb;
begin
 if public.read_depot_goldberg_handoff(depot) is not null then raise exception 'Pilot defaulted on'; end if;
 perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_build_object('id',three,'full',1,'loose',0)));
 sel:=(public.save_depot_opening_drink_selection(depot,null,array[gold,three])->>'revision')::uuid;
 perform public.save_depot_opening_returns(depot,1,null,'{"NB":{"complete:nb":5},"IB":{},"GN":{}}');
 perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(
  jsonb_build_object('id',gold,'revision',null,'kind','crate','units',12,'cost',8600,'selling',12000,'loose',1100),
  jsonb_build_object('id',three,'revision',null,'kind','crate','units',12,'cost',null,'selling',10000,'loose',null)
 ));
 begin
  perform public.post_depot_goldberg_handoff(depot,repeat('0',64));
  raise exception 'Disabled pilot accepted a write';
 exception when insufficient_privilege then null; end;
end;
$handoff$;
reset role;
update private.depot_goldberg_handoff_gate set enabled=true,business_id='ab950000-0000-4000-9000-000000000001';
set local role authenticated;
do $post$
declare
 depot constant uuid:='ab950000-0000-4000-9000-000000000001';
 gold uuid:=current_setting('bulk.gold')::uuid;
 t text; t2 text; p jsonb; sel uuid; rev uuid; result jsonb;
begin
 t:=public.read_depot_goldberg_handoff(depot)->>'reviewToken';
 if length(t) is distinct from 64 then raise exception 'No verified handoff token'; end if;
 p:=public.read_depot_opening_price_drafts(depot);
 sel:=(p->>'selectionRevision')::uuid;
 select (x->>'revision')::uuid into rev from jsonb_array_elements(p->'rows') x where x->>'id'=gold::text;
 perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(
  jsonb_build_object('id',gold,'revision',rev,'kind','crate','units',12,'cost',8600,'selling',12500,'loose',1200)
 ));
 begin
  perform public.post_depot_goldberg_handoff(depot,t);
  raise exception 'Stale price snapshot was accepted';
 exception when serialization_failure then null; end;
 t2:=public.read_depot_goldberg_handoff(depot)->>'reviewToken';
 if t2 is null or t2=t then raise exception 'Price revision did not change token'; end if;
 perform set_config('request.jwt.claim.sub','ab950000-0000-4000-8000-000000000003',true);
 if public.read_depot_goldberg_handoff(depot) is not null then raise exception 'Wrong depot saw preview'; end if;
 begin
  perform public.post_depot_goldberg_handoff(depot,t2);
  raise exception 'Wrong owner posted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','ab950000-0000-4000-8000-000000000002',true);
 result:=public.post_depot_goldberg_handoff(depot,t2);
 if result->>'state' is distinct from 'posted' or public.post_depot_goldberg_handoff(depot,t2) is distinct from result
 then raise exception 'Post and retry did not return same product'; end if;
 if public.read_depot_goldberg_handoff(depot)#>>'{snapshot,returns,counts,NB,complete:nb}' is distinct from '5'
   or jsonb_array_length(public.read_depot_goldberg_handoff(depot)#>'{snapshot,prices,rows}') is distinct from 2
   or public.read_depot_goldberg_handoff(depot)#>>'{snapshot,goldbergCount,fullCrates}' is distinct from '20'
 then raise exception 'Reopening the review did not preserve draft evidence'; end if;
 perform set_config('request.jwt.claim.sub','ab950000-0000-4000-8000-000000000003',true);
 if public.read_depot_goldberg_handoff(depot) is not null then raise exception 'Wrong owner saw posted snapshot'; end if;
end;
$post$;
reset role;
do $state$
declare depot constant uuid:='ab950000-0000-4000-9000-000000000001';
begin
 if (select count(*) from public.products where business_id=depot and full_crate_price=12500 and bottle_price=1200)<>1
  or (select count(*) from public.products where business_id=depot)<>1
  or (select count(*) from public.stock where business_id=depot and total_bottles=246)<>1
  or (select count(*) from private.business_physical_opening_lines where business_id=depot and kind='drink')<>1
  or (select count(*) from private.business_physical_opening_lines where business_id=depot)<>1
  or (select count(*) from private.depot_opening_price_drafts where business_id=depot)<>2
  or exists(select from public.sales where business_id=depot)
  or exists(select from public.empty_crate_stock where business_id=depot)
  or exists(select from public.customer_opening_balances where business_id=depot)
  or exists(select from private.business_sales_gate where enabled)
  or has_function_privilege('anon','public.post_depot_goldberg_handoff(uuid,text)','EXECUTE')
 then raise exception 'Unexpected stock or side effects'; end if;
 begin
  update private.businesses set status='active' where id=depot;
  raise exception 'Held pilot activated';
 exception when insufficient_privilege then null; end;
end;
$state$;
rollback;
