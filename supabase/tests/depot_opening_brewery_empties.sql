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
do $brewery$
declare
 depot constant uuid:='ab940000-0000-4000-9000-000000000001';
 rows jsonb;
 rev text;
begin
 rows:=public.read_opening_brewery_empties(depot);
 if jsonb_array_length(rows)<>3 or exists(select 1 from jsonb_array_elements(rows) x where x->'quantity'<>'null')
  then raise exception 'Uncounted brewery defaulted to a number'; end if;
 rows:=public.save_opening_brewery_empties(depot,'[{"brewery":"NB","quantity":17,"revision":null},{"brewery":"IB","quantity":0,"revision":null}]');
 if not exists(select 1 from jsonb_array_elements(rows) x where x->>'brewery'='NB' and x->>'quantity'='17')
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'brewery'='IB' and x->>'quantity'='0')
  or not exists(select 1 from jsonb_array_elements(rows) x where x->>'brewery'='GN' and x->'quantity'='null')
  then raise exception 'Grouped count, explicit zero or blank was lost'; end if;
 begin
  perform public.save_opening_brewery_empties(depot,'[{"brewery":"GN","quantity":3,"revision":null},{"brewery":"NB","quantity":99,"revision":null}]');
  raise exception 'Stale counts were overwritten';
 exception when serialization_failure then null; end;
 select x->>'revision' into rev from jsonb_array_elements(rows) x where x->>'brewery'='NB';
 perform public.save_opening_brewery_empties(depot,jsonb_build_array(jsonb_build_object('brewery','NB','quantity',19,'revision',rev)));
 perform set_config('request.jwt.claim.sub','ab940000-0000-4000-8000-000000000003',true);
 if public.read_opening_brewery_empties(depot) is not null then raise exception 'Unauthorized brewery reads'; end if;
 begin
  perform public.save_opening_brewery_empties(depot,'[{"brewery":"GN","quantity":99}]');
  raise exception 'Unauthorized brewery write';
 exception when insufficient_privilege then null; end;
end;
$brewery$;
reset role;
do $unposted$
begin
 if (select count(*) from private.depot_opening_brewery_empties)<>2
   or not exists(select 1 from private.depot_opening_brewery_empties where brewery='NB' and quantity=19)
   or exists(select 1 from public.empty_crate_stock) or exists(select 1 from public.empty_bottle_stock)
   or exists(select 1 from public.stock) or exists(select 1 from public.sales)
   or not exists(select 1 from private.depot_preprice_opening where full_crates=20 and loose_bottles=6 and empty_crates is null)
  then raise exception 'A group, drink or operational record unexpectedly changed';
 end if;
end;
$unposted$;
rollback;
