begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e2258000-0000-4000-9000-000000000112','a7300000-0000-4000-9000-000000000001','Synthetic regular NB repeat guard','NB',12,'nb12',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001','e2258000-0000-4000-9000-000000000112',max(version),'nb12' from private.crate_reference_releases;
set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 medium uuid:=(select id from public.product_catalogue where name='Medium Heineken');
 req uuid:=gen_random_uuid();
 req2 uuid:=gen_random_uuid();
 second jsonb;
 lines jsonb;
 medium_row public.products%rowtype;
 life uuid:=(select id from public.product_catalogue where name='Life');
 life_row public.products%rowtype;
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 r jsonb;
begin
 perform public.record_customer_empty_intake(d,c,gen_random_uuid(),dt,'[{"brewery":"NB","quantity":5}]','[]','[]','[]');
 begin
  perform public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,6);
  raise exception 'Stale NB pool admitted';
 exception when invalid_parameter_value then null; end;
 if exists(select from public.products where business_id=d and catalogue_product_id=medium) then
  raise exception 'Failed attempt created stock identity'; end if;
 r:=public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,5);
 if r is distinct from public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,5)
   or r->>'total'<>'36700' or r#>>'{lines,0,breweryReturnsOut}'<>'2'
   or r#>>'{lines,0,brewery}'<>'NB'
   or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":3}')
   or not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
       where p.business_id=d and p.catalogue_product_id=medium and p.purchase_only and not p.is_active and s.total_bottles=40)
 then raise exception 'Wrong NB pool, price, inventory, or receipt replay: %',r; end if;
 select * into strict medium_row from public.products where business_id=d and catalogue_product_id=medium;
 lines:=jsonb_build_array(jsonb_build_object('product_id',medium_row.id,'crates',1,'full_crates_out',1,
    'brewery_returns_out',1,'expected_brewery_returns',3,'cost_per_crate',18500,'expected_stock',40,'expected_empties',0,'bottles_per_crate',20,
    'crate_type_id',medium_row.crate_type_id,'expects_empties',true));
 second:=public.record_stock_delivery(d,req2,dt,lines);
 if second->>'total'<>'18500'
    or (second#>>'{lines,0,breweryReturnsOut}')::integer is distinct from 1
    or public.record_stock_delivery(d,req2,dt,lines) is distinct from second
    or public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,5) is distinct from r
    or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":2}')
    or (select total_bottles from public.stock where business_id=d and product_id=medium_row.id)<>60
 then raise exception 'Two receipts did not keep distinct cost, stock, pool and retry results'; end if;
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
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.record_first_medium_nb_pool_purchase(d,gen_random_uuid(),medium,dt,2,18350,20,2,1);
  raise exception 'Another owner was admitted';
 exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
