begin;

insert into auth.users(id) values
 ('d7e00000-0000-4000-8000-000000000001'),
 ('d7e00000-0000-4000-8000-000000000002'), ('d7e00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('d7e00000-0000-4000-8000-000000000003');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('d7e00000-0000-4000-8000-000000000011','active'),
 ('d7e00000-0000-4000-8000-000000000012','active'),
 ('d7e00000-0000-4000-8000-000000000013','setup');
insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('d7e00000-0000-4000-8000-000000000011','d7e00000-0000-4000-8000-000000000001','owner','active'),
 ('d7e00000-0000-4000-8000-000000000012','d7e00000-0000-4000-8000-000000000002','owner','active'),
 ('d7e00000-0000-4000-8000-000000000013','d7e00000-0000-4000-8000-000000000001','owner','active');
select set_config('request.jwt.claim.sub','d7e00000-0000-4000-8000-000000000001',true);
insert into public.customers(id,business_id,name,phone) values
 ('d7e00000-0000-4000-8000-000000000021','d7e00000-0000-4000-8000-000000000011','Test buyer','08000000001');

do $acl$
begin
  if has_function_privilege('anon','public.record_brewery_surplus_empty_stock(uuid,uuid,jsonb)','execute')
     or has_function_privilege('anon','public.owner_brewery_surplus_empty_stock(uuid,boolean,integer)','execute')
     or has_table_privilege('authenticated','private.brewery_surplus_empty_stock','INSERT,UPDATE,DELETE,SELECT') then
    raise exception 'Direct ledger or anonymous access';
  end if;
end;
$acl$;

set local role authenticated;
do $test$
declare
  depot constant uuid := 'd7e00000-0000-4000-8000-000000000011';
  other_depot constant uuid := 'd7e00000-0000-4000-8000-000000000012';
  setup_depot constant uuid := 'd7e00000-0000-4000-8000-000000000013';
  cust constant uuid := 'd7e00000-0000-4000-8000-000000000021';
  req constant uuid := 'd7e00000-0000-4000-8000-000000000051';
  dt constant date := (now() at time zone 'Africa/Lagos')::date;
  got jsonb;
begin
  if public.owner_brewery_surplus_empty_stock(depot,true) <> '{"totals":{},"returns":[]}'::jsonb then
    raise exception 'Installation created stock';
  end if;
  perform public.record_customer_empty_intake(depot,cust,req,dt,'[{"brewery":"IB","quantity":8},{"brewery":"NB","quantity":4}]','[]','[]','[]');
  got := public.owner_brewery_surplus_empty_stock(depot,true);
  if got#>>'{returns,0,customer}' is distinct from 'Test buyer' or got#>>'{returns,0,requestId}' is distinct from req::text then
    raise exception 'Saved return not visible to owner: %', got;
  end if;
  if public.owner_brewery_surplus_empty_stock(depot,true,20)->'returns' <> '[]'::jsonb then
    raise exception 'Saved return outside current page';
  end if;
  if public.owner_brewery_surplus_empty_stock(depot,false)->'returns' <> '[]'::jsonb then
    raise exception 'Stock summary disclosed customer list';
  end if;

  perform set_config('request.jwt.claim.sub','d7e00000-0000-4000-8000-000000000002',true);
  begin
    perform public.owner_brewery_surplus_empty_stock(depot,true);
    raise exception 'Another owner read this depot';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_brewery_surplus_empty_stock(depot,req,'{"NB":2}');
    raise exception 'Another owner posted to this depot';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_brewery_surplus_empty_stock(other_depot,req,'{"NB":2}');
    raise exception 'Another owner reused a foreign receipt';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub','d7e00000-0000-4000-8000-000000000001',true);
  begin
    perform public.owner_brewery_surplus_empty_stock(setup_depot,true);
    raise exception 'Setup depot shares live stock';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_brewery_surplus_empty_stock(depot,req,'{"NB":2,"IB":9}');
    raise exception 'An oversize line was accepted with a valid line';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_brewery_surplus_empty_stock(depot,req,'{"GN":1}');
    raise exception 'Brewery not on the receipt was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_brewery_surplus_empty_stock(depot,req,'{"NB":0}');
    raise exception 'Zero count accepted';
  exception when invalid_parameter_value then null; end;
  if public.owner_brewery_surplus_empty_stock(depot,false)->'totals' <> '{}'::jsonb then
    raise exception 'A failed multi-line save left partial stock';
  end if;

  got := public.record_brewery_surplus_empty_stock(depot,req,'{"NB":2,"IB":3}');
  if got <> public.record_brewery_surplus_empty_stock(depot,req,'{"IB":3,"NB":2}') then
    raise exception 'Exact retry changed response';
  end if;
  begin
    perform public.record_brewery_surplus_empty_stock(depot,req,'{"NB":3}');
    raise exception 'Modified duplicate accepted';
  exception when unique_violation then null; end;
  if public.owner_brewery_surplus_empty_stock(depot,true) <> '{"totals":{"NB":2,"IB":3},"returns":[]}'::jsonb then
    raise exception 'Surplus totals were incorrect or saved return remained eligible';
  end if;
end;
$test$;

reset role;
do $audit$
declare
  depot constant uuid := 'd7e00000-0000-4000-8000-000000000011';
begin
  if (select count(*) from private.brewery_surplus_empty_stock where business_id=depot)<>2
    or exists(select from private.brewery_surplus_empty_stock where business_id=depot
      and actor_id<>'d7e00000-0000-4000-8000-000000000001')
    or exists(select from public.empty_crate_stock where business_id=depot)
    or exists(select from public.empty_bottle_stock where business_id=depot)
    or exists(select from public.sales where business_id=depot)
    or exists(select from public.bottle_obligations where business_id=depot) then
    raise exception 'Surplus audit is wrong or touched unrelated stock or customer records';
  end if;
end;
$audit$;
rollback;
