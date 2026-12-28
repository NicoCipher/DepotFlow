-- Disposable only: every business, price and switch change below rolls back.
begin;
insert into auth.users(id) values
 ('afda0000-0000-4000-8000-000000000001'),('afda0000-0000-4000-8000-000000000002'),
 ('afda0000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('afda0000-0000-4000-8000-000000000001')
  on conflict (singleton) do nothing;
insert into private.businesses(id,status,legacy_singleton) values
 ('afda0000-0000-4000-9000-000000000001','active',true)
 on conflict (legacy_singleton) do nothing;
insert into private.businesses(id,status) values
 ('afda0000-0000-4000-9000-000000000002','active'),('afda0000-0000-4000-9000-000000000003','active');
insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('afda0000-0000-4000-9000-000000000002','afda0000-0000-4000-8000-000000000002','owner','active'),
 ('afda0000-0000-4000-9000-000000000003','afda0000-0000-4000-8000-000000000003','owner','active');
insert into private.legacy_write_scope_gate(singleton,business_id,enabled,enabled_at)
  select true,id,true,now() from private.businesses where legacy_singleton is true
  on conflict (singleton) do update set enabled=true;

update private.business_assortment_setup_gate set enabled=true;
select set_config('request.jwt.claim.sub','afda0000-0000-4000-8000-000000000002',true);
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
  values('afda0000-0000-4000-a000-000000000002','afda0000-0000-4000-9000-000000000002','Fixture Trophy','International Breweries',12,false);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,catalogue_product_id)
  values ('afda0000-0000-4000-b000-000000000002','afda0000-0000-4000-9000-000000000002','Trophy fixture','60 cl',
    12,9200,4700,2400,1000,true,'International Breweries','Fixture Trophy','Trophy',
    'afda0000-0000-4000-a000-000000000002',(select id from public.product_catalogue where name='Trophy' order by id limit 1));
select set_config('request.jwt.claim.sub','afda0000-0000-4000-8000-000000000003',true);
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
  values('afda0000-0000-4000-a000-000000000003','afda0000-0000-4000-9000-000000000003','Fixture Trophy','International Breweries',12,false);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id)
  values ('afda0000-0000-4000-b000-000000000003','afda0000-0000-4000-9000-000000000003','Trophy fixture','60 cl',
    12,9500,1050,true,'International Breweries','Fixture Trophy','Trophy','afda0000-0000-4000-a000-000000000003');

select set_config('test.price_history_before',(select count(*)::text from public.product_selling_price_history),true);
select set_config('test.cost_history_before',(select count(*)::text from public.product_cost_history),true);
select set_config('test.stock_movements_before',(select count(*)::text from public.stock_movements),true);
select set_config('test.price_product_before',(select (to_jsonb(p)-'full_crate_price')::text from public.products p where id='afda0000-0000-4000-b000-000000000002'),true);
select set_config('request.jwt.claim.sub','afda0000-0000-4000-8000-000000000002',true);

do $direct$
begin
  begin
    update public.products set full_crate_price=12000 where id='afda0000-0000-4000-b000-000000000002';
    raise exception 'The raw product update bypassed the scoped write guard';
  exception when insufficient_privilege then null; end;
  if has_function_privilege('anon','public.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer)','EXECUTE') then
    raise exception 'Anonymous role can call the price writer';
  end if;
end $direct$;

set local role authenticated;
do $owner$
declare
  depot_a constant uuid:='afda0000-0000-4000-9000-000000000002';
  depot_b constant uuid:='afda0000-0000-4000-9000-000000000003';
  drink_a constant uuid:='afda0000-0000-4000-b000-000000000002';
  drink_b constant uuid:='afda0000-0000-4000-b000-000000000003';
  rows jsonb;
  saved jsonb;
  revision_first uuid;
  revision_second uuid;
begin
  rows:=public.owner_depot_crate_selling_prices(depot_a);
  if jsonb_array_length(rows)<>1 or not rows @> jsonb_build_array(jsonb_build_object(
     'id',drink_a,'price',9200,'revision',null
  )) then raise exception 'Wrong price list: %',rows; end if;

  begin
    perform public.owner_depot_crate_selling_prices(depot_b);
    raise exception 'Read leaked another depot';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_depot_crate_selling_price(depot_b,drink_b,9500,null,9300);
    raise exception 'Saved another depot price';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_depot_crate_selling_price(depot_a,drink_b,9500,null,9300);
    raise exception 'Used a foreign product with a permitted depot';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_depot_crate_selling_price(depot_a,drink_a,9200,null,9340);
    raise exception 'Accepted invalid amount';
  exception when invalid_parameter_value then null; end;

  saved:=public.save_depot_crate_selling_price(depot_a,drink_a,9200,null,9300);
  revision_first:=(saved->>'revision')::uuid;
  if (saved->>'price')::int<>9300 or revision_first is null then
    raise exception 'Save returned incorrect price or revision: %',saved;
  end if;
  if public.save_depot_crate_selling_price(depot_a,drink_a,9300,revision_first,9300) is distinct from saved then
    raise exception 'A no-change request added a revision';
  end if;

  begin
    perform public.save_depot_crate_selling_price(depot_a,drink_a,9200,null,9400);
    raise exception 'Accepted a stale original form';
  exception when serialization_failure then null; end;
  saved:=public.save_depot_crate_selling_price(depot_a,drink_a,9300,revision_first,9200);
  revision_second:=(saved->>'revision')::uuid;
  if revision_second is null or revision_second=revision_first then raise exception 'Missing new revision'; end if;
  begin
    perform public.save_depot_crate_selling_price(depot_a,drink_a,9200,null,9400);
    raise exception 'Accepted a stale form after the old price returned';
  exception when serialization_failure then null; end;
  saved:=public.save_depot_crate_selling_price(depot_a,drink_a,9200,revision_second,9300);
  if not public.owner_depot_crate_selling_prices(depot_a) @> jsonb_build_array(
    jsonb_build_object('id',drink_a,'price',9300,'revision',saved->'revision')
  ) then raise exception 'Price list did not reflect the last revision'; end if;
end $owner$;

reset role;
do $audit$
begin
  if (select count(*) from private.depot_crate_selling_price_audit where business_id='afda0000-0000-4000-9000-000000000002'
      and actor_id='afda0000-0000-4000-8000-000000000002')<>3
     or exists(select from private.depot_crate_selling_price_context)
     or (select (to_jsonb(p)-'full_crate_price')::text from public.products p where id='afda0000-0000-4000-b000-000000000002') is distinct from current_setting('test.price_product_before')
     or (select full_crate_price from public.products where id='afda0000-0000-4000-b000-000000000003')<>9500
     or (select count(*) from public.product_selling_price_history)<>current_setting('test.price_history_before')::bigint
     or (select count(*) from public.product_cost_history)<>current_setting('test.cost_history_before')::bigint
     or (select count(*) from public.stock_movements)<>current_setting('test.stock_movements_before')::bigint
  then raise exception 'Audit or isolation check failed'; end if;
end $audit$;

update private.business_memberships set status='disabled' where user_id='afda0000-0000-4000-8000-000000000002';
set local role authenticated;
do $revoked$
begin
  begin
    perform public.owner_depot_crate_selling_prices('afda0000-0000-4000-9000-000000000002');
    raise exception 'Revoked owner could read the price list';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_depot_crate_selling_price('afda0000-0000-4000-9000-000000000002','afda0000-0000-4000-b000-000000000002',9300,null,9500);
    raise exception 'Revoked owner reached the price writer';
  exception when insufficient_privilege then null; end;
end $revoked$;
reset role;
rollback;
