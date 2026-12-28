begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 medium uuid:=(select id from public.product_catalogue where name='Medium Heineken');
 req uuid:=gen_random_uuid();
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 r jsonb;
begin
 perform public.record_customer_empty_intake(d,c,gen_random_uuid(),dt,'[{"brewery":"NB","quantity":3}]','[]','[]','[]');
 begin
  perform public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,4);
  raise exception 'Stale NB pool admitted';
 exception when invalid_parameter_value then null; end;
 if exists(select from public.products where business_id=d and catalogue_product_id=medium) then
  raise exception 'Failed attempt created stock identity'; end if;
 r:=public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,3);
 if r is distinct from public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,3)
   or r->>'total'<>'36700' or r#>>'{lines,0,breweryReturnsOut}'<>'2'
   or r#>>'{lines,0,brewery}'<>'NB'
   or not (public.stock_delivery_overview(d)->'returnedCrateStock' @> '{"NB":1}')
   or not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
       where p.business_id=d and p.catalogue_product_id=medium and p.purchase_only and not p.is_active and s.total_bottles=40)
 then raise exception 'Wrong NB pool, price, inventory, or receipt replay: %',r; end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.record_first_medium_nb_pool_purchase(d,gen_random_uuid(),medium,dt,2,18350,20,2,1);
  raise exception 'Another owner was admitted';
 exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
