begin;
do $shared_identity$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 shared constant uuid:='e2258000-0000-4000-9000-000000000393';
 link private.depot_crate_reference_links%rowtype;
 sku uuid:=(select id from public.product_catalogue where name='Tiger');
begin
 delete from private.depot_crate_reference_links where business_id=d and crate_type_id=shared returning * into strict link;
 if private.tiger_shared_nb20_crate(d) is not null
    or exists(select 1 from private.first_catalogue_purchase_identity(d,sku)) then
   raise exception 'Same-size unlinked physical crate was inferred from its name or pockets';
 end if;
 insert into private.depot_crate_reference_links select (link).*;
 if private.tiger_shared_nb20_crate(d) is distinct from shared
   or not exists(select 1 from private.first_catalogue_purchase_identity(d,sku) where crate_id=shared)
   or exists(select 1 from private.first_catalogue_purchase_identity(d,
     (select id from public.product_catalogue where name='Goldberg Black' and manufacturer='NB'))) then
   raise exception 'Shared link failed or a tentative sibling mapping was activated';
 end if;
end
$shared_identity$;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e2258000-0000-4000-9000-000000000392','a7300000-0000-4000-9000-000000000001','Synthetic regular NB repeat guard','NB',12,'nb12',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001','e2258000-0000-4000-9000-000000000392',max(version),'nb12' from private.crate_reference_releases;
do $owners$
declare
 actor uuid;
 other uuid;
begin
 select user_id into strict actor from private.business_memberships
  where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active';
 select user_id into strict other from private.business_memberships
  where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active';
 if actor=other then raise exception 'Repeat purchase fixture needs two different depot owners'; end if;
 perform set_config('test.repeat_owner',actor::text,true);
 perform set_config('test.repeat_other',other::text,true);
end;
$owners$;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.repeat_owner'),true);
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 tiger uuid:=(select id from public.product_catalogue where name='Tiger');
 req uuid:=gen_random_uuid();
 req2 uuid:=gen_random_uuid();
 second jsonb;
 without_empties jsonb;
 lines jsonb;
 tiger_row public.products%rowtype;
 shared constant uuid:='e2258000-0000-4000-9000-000000000393';
 crates_before bigint:=(select count(*) from public.crate_types where business_id=d);
 life uuid:=(select id from public.product_catalogue where name='Life');
 life_row public.products%rowtype;
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 r jsonb;
begin
 perform public.record_customer_empty_intake(d,c,gen_random_uuid(),dt,'[{"brewery":"GN","quantity":5}]','[]','[]','[]');
 begin
  perform public.record_first_medium_nb_pool_purchase(d,req,tiger,dt,2,18350,20,2,5);
  raise exception 'Wrong-family complete sets admitted to Tiger purchase';
 exception when invalid_parameter_value then
   if sqlerrm not like '%Returned crate counts changed%' then raise; end if;
 end;
 perform public.record_customer_empty_intake(d,c,gen_random_uuid(),dt,'[{"brewery":"NB","quantity":5}]','[]','[]','[]');
 begin
  perform public.record_first_medium_nb_pool_purchase(d,req,tiger,dt,2,18350,20,2,6);
  raise exception 'Stale NB pool admitted';
 exception when invalid_parameter_value then null; end;
 if not exists(select 1 from jsonb_array_elements(public.first_catalogue_purchase_options(d)) p
   where p->>'id'=tiger::text and p @> '{"ready":true,"units":20,"alreadySetUp":false}') then
  raise exception 'Tiger missing from the owner purchase options';
 end if;
 if exists(select from public.products where business_id=d and catalogue_product_id=tiger) then
  raise exception 'Failed attempt created stock identity'; end if;
 r:=public.record_first_medium_nb_pool_purchase(d,req,tiger,dt,2,18350,20,2,5);
 if r is distinct from public.record_first_medium_nb_pool_purchase(d,req,tiger,dt,2,18350,20,2,5)
   or r->>'total'<>'36700' or r#>>'{lines,0,breweryReturnsOut}'<>'2'
   or r#>>'{lines,0,brewery}'<>'NB'
   or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":3,"GN":5}')
   or not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
       where p.business_id=d and p.catalogue_product_id=tiger and p.purchase_only and not p.is_active and s.total_bottles=40)
 then raise exception 'Wrong NB pool, price, inventory, or receipt replay: %',r; end if;
 select * into strict tiger_row from public.products where business_id=d and catalogue_product_id=tiger;
 if tiger_row.crate_type_id is distinct from shared or tiger_row.bottle_type is distinct from 'Tiger'
    or crates_before<>(select count(*) from public.crate_types where business_id=d)
    or not exists(select from public.crate_types where id=shared and name='Star Radler crate') then
  raise exception 'Tiger must reuse the linked NB20 crate without renaming it, creating a crate, or sharing bottle identity';
 end if;
 lines:=jsonb_build_array(jsonb_build_object('product_id',tiger_row.id,'crates',1,'full_crates_out',1,
    'brewery_returns_out',1,'expected_brewery_returns',3,'cost_per_crate',18500,'expected_stock',40,'expected_empties',0,'bottles_per_crate',20,
    'crate_type_id',tiger_row.crate_type_id,'expects_empties',true));
 second:=public.record_stock_delivery(d,req2,dt,lines);
 if second->>'total'<>'18500'
    or (second#>>'{lines,0,breweryReturnsOut}')::integer is distinct from 1
    or public.record_stock_delivery(d,req2,dt,lines) is distinct from second
    or public.record_first_medium_nb_pool_purchase(d,req,tiger,dt,2,18350,20,2,5) is distinct from r
    or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}')
    or (select total_bottles from public.stock where business_id=d and product_id=tiger_row.id)<>60
 then raise exception 'Two receipts did not keep distinct cost, stock, pool and retry results'; end if;
 -- In a second tab, the draft still shows three sets after another receipt spent one.
 -- Use the current drink stock so only the stale NB snapshot can explain rejection.
 begin
  perform public.record_stock_delivery(d,gen_random_uuid(),dt,
    jsonb_build_array((lines->0) || '{"expected_stock":60}'::jsonb));
  raise exception 'Stale repeat purchase could spend from the NB pool';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Returned crate counts changed%' then raise; end if;
 end;
 if not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}')
    or (select total_bottles from public.stock where business_id=d and product_id=tiger_row.id)<>60
 then raise exception 'Stale repeat purchase changed stock or the pool'; end if;
 perform public.record_first_catalogue_purchase(d,gen_random_uuid(),life,dt,1,9000,12,0);
 select * into strict life_row from public.products where business_id=d and catalogue_product_id=life;
 begin
  perform public.record_stock_delivery(d,gen_random_uuid(),dt,jsonb_build_array(jsonb_build_object(
   'product_id',life_row.id,'crates',1,'full_crates_out',1,'brewery_returns_out',1,'expected_brewery_returns',2,
   'cost_per_crate',9000,'expected_stock',12,'expected_empties',0,'bottles_per_crate',12,'crate_type_id',life_row.crate_type_id,'expects_empties',true)));
  raise exception 'Unrelated inactive NB drink could spend the pool';
 exception when invalid_parameter_value then
  if sqlerrm not like '%no matching brewery return stock%' then raise; end if;
 end;
 if not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}') then
   raise exception 'Rejected different drink changed pool';
 end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.repeat_other'),true);
 begin
  perform public.record_first_medium_nb_pool_purchase(d,gen_random_uuid(),tiger,dt,2,18350,20,2,1);
  raise exception 'Another owner was admitted on the first-purchase path';
 exception when insufficient_privilege then null; end;
 begin
  perform public.record_stock_delivery(d,gen_random_uuid(),dt,lines);
  raise exception 'Another owner was admitted on the ordinary receiving path';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.repeat_owner'),true);
 if not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}')
    or (select total_bottles from public.stock where business_id=d and product_id=tiger_row.id)<>60
 then raise exception 'Denied purchase changed stock or the pool'; end if;
 without_empties:=public.record_stock_delivery(d,gen_random_uuid(),dt,
    jsonb_build_array(((lines->0) - 'expected_brewery_returns') || '{"full_crates_out":0,"brewery_returns_out":0,"expected_stock":60}'::jsonb));
 if without_empties->>'total'<>'18500'
    or coalesce((without_empties#>>'{lines,0,breweryReturnsOut}')::integer,0)<>0
    or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}')
    or (select total_bottles from public.stock where business_id=d and product_id=tiger_row.id)<>80
 then raise exception 'A later no-empties purchase debited the pool or recorded wrong stock'; end if;
end;
$test$;
rollback;
