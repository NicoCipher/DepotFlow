begin;
select set_config('test.big_ice_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
select set_config('test.big_ice_other',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.big_ice_owner'),true);
select public.record_first_catalogue_purchase('a7300000-0000-4000-9000-000000000001',gen_random_uuid(),
 (select id from public.product_catalogue where name='Origin'),(now() at time zone 'Africa/Lagos')::date,1,9200,12,0);
reset role;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
 select t.id,t.business_id,t.name,2 from public.crate_types t
 where t.business_id='a7300000-0000-4000-9000-000000000001' and t.variant='gn12';
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
set local role authenticated;
create function pg_temp.big_ice_test_attempt(d uuid,r uuid,dt date,l jsonb) returns jsonb
language plpgsql as $test_attempt$
declare a jsonb;
begin
  a:=public.stock_delivery_attempt(d,r,dt,l);
  if a is null then raise exception 'No verified receipt journal' using errcode='42501'; end if;
  if not (a->>'matches')::boolean then raise exception 'Changed purchase attempt' using errcode='22023'; end if;
  return public.commit_stock_delivery_attempt(d,r);
end
$test_attempt$;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 big_ice uuid:=(select id from public.product_catalogue where name='Big Ice');
 origin uuid:=(select id from public.product_catalogue where name='Origin');
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 req uuid:=gen_random_uuid();
 p public.products%rowtype;
 q public.products%rowtype;
 a jsonb;
 b jsonb;
 opts jsonb;
 r jsonb;
 previous_attempt jsonb;
begin
 -- The same signed browser fixture already saved a prior purchase in depot A.
 -- Pause only its saved recovery entry inside this rolled-back test.
 previous_attempt:=public.stock_delivery_attempt(d);
 if previous_attempt is not null then
   if jsonb_typeof(previous_attempt->'receipt') is distinct from 'object'
      or not public.dismiss_stock_delivery_attempt(d,(previous_attempt->>'requestId')::uuid,true) then
     raise exception 'Expected only a previous saved recovery entry in the disposable fixture';
   end if;
 end if;
 perform public.record_customer_empty_intake(d,'a7300000-0000-4000-9000-000000000051',gen_random_uuid(),dt,'[{"brewery":"GN","quantity":1}]','[]','[]','[]');
 select * into strict p from public.products where business_id=d and catalogue_product_id=origin;
 select row into strict opts from jsonb_array_elements(public.first_catalogue_purchase_options(d)) row where row->>'id'=big_ice::text;
 if opts->>'plannedGuinnessSets' is distinct from '1' or opts->>'plannedEmptyCount' is distinct from '2' then
  raise exception 'Complete and exact sources not reported separately: %',opts;
 end if;
 a:=jsonb_build_object('product_id',opts->>'plannedProductId',
   'crate_type_id',p.crate_type_id,'expects_empties',true,'expected_stock',0,'catalogue_id',big_ice,'crates',1,'cost_per_crate',16850,
   'bottles_per_crate',12,'full_crates_out',1,'expected_empties',2,'brewery_returns_out',1,'expected_brewery_returns',1);
 b:=jsonb_build_object('product_id',p.id,'crates',2,'full_crates_out',0,'cost_per_crate',9300,
                      'expected_stock',12,'expected_empties',0,'bottles_per_crate',12,'crate_type_id',p.crate_type_id,'expects_empties',true);
 perform set_config('request.jwt.claim.sub',current_setting('test.big_ice_other'),true);
 begin
  perform pg_temp.big_ice_test_attempt(d,req,dt,jsonb_build_array(a,b));
  raise exception 'Other owner could write';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.big_ice_owner'),true);
 begin
  perform pg_temp.big_ice_test_attempt(d,req,dt,jsonb_build_array(a||'{"expected_brewery_returns":2}'::jsonb,b));
  raise exception 'Stale complete stock was accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Returned crate counts changed%' then raise; end if;
 end;
 begin
  perform pg_temp.big_ice_test_attempt(d,req,dt,jsonb_build_array(a||'{"empty_bottles_out":1}'::jsonb,b));
  raise exception 'Loose bottles were admitted as complete sets';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Unsupported first-purchase entry%' then raise; end if;
 end;
 if exists(select from public.products where business_id=d and catalogue_product_id=big_ice) then
  raise exception 'Rejected plan created first drink';
 end if;
 r:=pg_temp.big_ice_test_attempt(d,req,dt,jsonb_build_array(a,b));
 select * into strict q from public.products where business_id=d and catalogue_product_id=big_ice;
 if r->>'total'<>'35450' or jsonb_array_length(r->'lines')<>2 or q.crate_type_id<>p.crate_type_id or q.is_active
   or (select total_bottles from public.stock where business_id=d and product_id=q.id) is distinct from 12
   or (select total_bottles from public.stock where business_id=d and product_id=p.id) is distinct from 36
   or not r->'lines' @> jsonb_build_array(jsonb_build_object('name','Big Ice','fullCratesOut',1,'breweryReturnsOut',1,'brewery','GN'))
   or public.commit_stock_delivery_attempt(d,req) is distinct from r
   or coalesce((public.stock_delivery_overview(d)#>>'{returnedCrateStock,GN}')::integer,0)<>0
   or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=p.crate_type_id) is distinct from 2 then
   raise exception 'Incorrect stock, complete-set debit, or receipt replay %',r;
 end if;
end
$test$;
rollback;
