-- Disposable-only synthetic owner and exact catalogue identities.
begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e1322000-0000-4000-9000-000000000110','a7300000-0000-4000-9000-000000000001','Synthetic Radler 20','NB',20,'nb-radler20',false),
('e1322000-0000-4000-9000-000000000113','a7300000-0000-4000-9000-000000000001','Synthetic unrelated NB20','NB',20,'medium-heineken20',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
values('a7300000-0000-4000-9000-000000000001','e1322000-0000-4000-9000-000000000110',1,'nb-radler20');
-- An existing distinct drink on the same crate must not be rewritten.
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family,catalogue_product_id)
values('e1322000-0000-4000-9000-000000000114','a7300000-0000-4000-9000-000000000001','Synthetic Desperados',20,1000,50,true,'Desperados','e1322000-0000-4000-9000-000000000110','NB',(select id from public.product_catalogue where name='Desperados'));
insert into public.stock(product_id,total_bottles,business_id)
values('e1322000-0000-4000-9000-000000000114',7,'a7300000-0000-4000-9000-000000000001');
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family,catalogue_product_id)
values('e1322000-0000-4000-9000-000000000115','a7300000-0000-4000-9000-000000000001','Synthetic Radler',20,1000,50,true,'Radler','e1322000-0000-4000-9000-000000000110','NB','d750a597-8323-4af7-b9dc-7067bdd8c346');
insert into public.stock(product_id,total_bottles,business_id)
values('e1322000-0000-4000-9000-000000000115',11,'a7300000-0000-4000-9000-000000000001');
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
values('e1322000-0000-4000-9000-000000000110','a7300000-0000-4000-9000-000000000001','Synthetic Radler 20',2);
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;
do $identity$
declare d uuid:='a7300000-0000-4000-9000-000000000001';
 tiger uuid:='2293e9e3-f9a3-4216-940d-07a644710868';
 radler uuid:='d750a597-8323-4af7-b9dc-7067bdd8c346';
 crate uuid:='e1322000-0000-4000-9000-000000000110';
begin
 if (select count(*) from private.first_catalogue_purchase_identity(d,tiger))<>1 or
 not exists(select from private.first_catalogue_purchase_identity(d,tiger) where name='Tiger' and units=20 and brewery='NB' and crate_id=crate and bootstrap_code is null)
 or not exists(select from private.first_catalogue_purchase_identity(d,radler) where name='Radler' and crate_id=crate)
 then raise exception 'Tiger exact linked physical identity unavailable'; end if;
 if exists(select from private.first_catalogue_purchase_identity('a7300000-0000-4000-9000-000000000002',tiger))
 then raise exception 'Unlinked depot admitted Tiger'; end if;
end;
$identity$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $purchase$
declare d uuid:='a7300000-0000-4000-9000-000000000001';
 tiger uuid:='2293e9e3-f9a3-4216-940d-07a644710868';
 crate uuid:='e1322000-0000-4000-9000-000000000110';
 req uuid:=gen_random_uuid(); dt date:=(now() at time zone 'Africa/Lagos')::date;
 result jsonb; product uuid; planned jsonb; attempt jsonb; bad jsonb; attempted uuid;
 again uuid:=gen_random_uuid(); second jsonb; previous_attempt jsonb; pool_before integer:=(public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer;
 crate_count integer:=(select count(*) from public.crate_types where business_id=d);
begin
 previous_attempt:=public.stock_delivery_attempt(d);
 if previous_attempt is not null and (jsonb_typeof(previous_attempt->'receipt') is distinct from 'object' or not public.dismiss_stock_delivery_attempt(d,(previous_attempt->>'requestId')::uuid,true)) then raise exception 'Prior purchase pending'; end if;
 if not public.first_catalogue_purchase_options(d) @> jsonb_build_array(jsonb_build_object('id',tiger,'units',20,'ready',true,'alreadySetUp',false))
 then raise exception 'Tiger missing from purchase options'; end if;
 planned:=jsonb_build_object('product_id',(select row->>'plannedProductId' from jsonb_array_elements(public.first_catalogue_purchase_options(d)) row where row->>'id'=tiger::text),
  'crate_type_id',crate,'expects_empties',true,'expected_stock',0,'catalogue_id',tiger,'crates',1,'cost_per_crate',1000,
  'bottles_per_crate',20,'full_crates_out',0,'expected_empties',0);
 for bad in select value from jsonb_array_elements(jsonb_build_array(
   planned||jsonb_build_object('crate_type_id','e1322000-0000-4000-9000-000000000113'),
   planned||jsonb_build_object('full_crates_out',1,'expected_empties',0,'brewery_returns_out',1,'expected_brewery_returns',1)))
 loop
  attempted:=gen_random_uuid();
  begin
   attempt:=public.stock_delivery_attempt(d,attempted,dt,jsonb_build_array(bad));
   if attempt is not null and coalesce((attempt->>'matches')::boolean,false) then
    perform public.commit_stock_delivery_attempt(d,attempted);
    raise exception 'Wrong crate or generic brewery pool unexpectedly accepted';
   end if;
  exception when invalid_parameter_value then null; end;
  if exists(select from public.products where business_id=d and catalogue_product_id=tiger)
  then raise exception 'Failed first purchase created a product'; end if;
 end loop;
 begin
  perform public.record_first_catalogue_purchase(d,req,tiger,dt,1,1000,21,0);
  raise exception 'Incorrect pack admitted';
 exception when invalid_parameter_value then null; end;
 planned:=planned||jsonb_build_object('full_crates_out',1,'expected_empties',2);
 attempt:=public.stock_delivery_attempt(d,req,dt,jsonb_build_array(planned));
 if (attempt->>'matches')::boolean is distinct from true then raise exception 'First cart was not pinned'; end if;
 result:=public.commit_stock_delivery_attempt(d,req);
 product:=(result#>>'{lines,0,productId}')::uuid;
 if not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
 where p.id=product and p.business_id=d and p.crate_type_id=crate and p.bottle_type='Tiger'
 and p.purchase_only and not p.is_active and s.total_bottles=20)
 or public.commit_stock_delivery_attempt(d,req) is distinct from result
 or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from 1
 then raise exception 'Tiger lost distinct bottle stock or replay idempotency'; end if;
 if not public.dismiss_stock_delivery_attempt(d,req,true) then raise exception 'Could not dismiss saved first purchase'; end if;
 planned:=(planned-'catalogue_id')||jsonb_build_object('product_id',product,'expected_stock',20,'expected_empties',1);
 begin
  attempt:=public.stock_delivery_attempt(d,again,dt,jsonb_build_array(planned||jsonb_build_object('brewery_returns_out',1,'expected_brewery_returns',pool_before)));
  perform public.commit_stock_delivery_attempt(d,again);
  raise exception 'Repeat generic brewery pool accepted';
 exception when invalid_parameter_value then null; end;
 attempt:=public.stock_delivery_attempt(d,again,dt,jsonb_build_array(planned));
 if (attempt->>'matches')::boolean is distinct from true then raise exception 'Repeat cart was not pinned'; end if;
 second:=public.commit_stock_delivery_attempt(d,again);
 if public.commit_stock_delivery_attempt(d,again) is distinct from second
 or (select total_bottles from public.stock where business_id=d and product_id=product) is distinct from 40
 or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from 0
 or (public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer is distinct from pool_before
 or not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id) where p.business_id=d and p.id='e1322000-0000-4000-9000-000000000115' and p.crate_type_id=crate and p.bottle_type='Radler' and s.total_bottles=11)
 then raise exception 'Repeat purchase or same-crate stock mismatch'; end if;
 if not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
 where p.id='e1322000-0000-4000-9000-000000000114' and p.business_id=d and p.crate_type_id=crate
 and p.bottle_type='Desperados' and s.total_bottles=7)
 or (select count(*) from public.crate_types where business_id=d)<>crate_count
 then raise exception 'Existing shared crate or distinct drink was changed'; end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.first_catalogue_purchase_options(d);
  raise exception 'Foreign owner got purchase options';
 exception when insufficient_privilege then null; end;
 begin
  perform public.record_first_catalogue_purchase(d,gen_random_uuid(),tiger,dt,1,1000,20,0);
  raise exception 'Foreign owner purchased Tiger';
 exception when insufficient_privilege then null; end;
end;
$purchase$;
rollback;
