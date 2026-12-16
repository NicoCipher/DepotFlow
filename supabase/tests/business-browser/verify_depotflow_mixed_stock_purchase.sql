begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000002',enabled=true where singleton;
select set_config('test.mixed_owner',(select user_id::text from private.business_memberships where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
select set_config('test.mixed_other',(select user_id::text from private.business_memberships where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.mixed_owner'),true);
select public.record_first_catalogue_purchase('a7300000-0000-4000-9000-000000000002',gen_random_uuid(),
 (select id from public.product_catalogue where name='Origin'),(now() at time zone 'Africa/Lagos')::date,1,9200,12,0);
reset role;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
 select t.id,t.business_id,t.name,2 from public.crate_types t
 where t.business_id='a7300000-0000-4000-9000-000000000002' and t.variant='gn12';
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
set local role authenticated;
-- Exercise the actual persisted attempt endpoint; no parallel purchase journal.
create function pg_temp.mixed_test_attempt(d uuid,r uuid,dt date,l jsonb) returns jsonb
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
 d constant uuid:='a7300000-0000-4000-9000-000000000002';
 big_ice uuid:=(select id from public.product_catalogue where name='Big Ice');
 origin uuid:=(select id from public.product_catalogue where name='Origin');
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 req uuid:=gen_random_uuid();
 p public.products%rowtype;
 q public.products%rowtype;
 a jsonb;
 b jsonb;
 r jsonb;
begin
 select * into strict p from public.products where business_id=d and catalogue_product_id=origin;
 a:=jsonb_build_object('product_id',(select row->>'plannedProductId' from jsonb_array_elements(public.first_catalogue_purchase_options(d)) row where row->>'id'=big_ice::text),
   'crate_type_id',p.crate_type_id,'expects_empties',true,'expected_stock',0,'catalogue_id',big_ice,'crates',1,'cost_per_crate',16850,'bottles_per_crate',12,'full_crates_out',1,'expected_empties',2);
 b:=jsonb_build_object('product_id',p.id,'crates',2,'full_crates_out',0,'cost_per_crate',9300,
                      'expected_stock',12,'expected_empties',0,'bottles_per_crate',12,'crate_type_id',p.crate_type_id,'expects_empties',true);
 perform set_config('request.jwt.claim.sub',current_setting('test.mixed_other'),true);
 begin
  perform pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a,b));
  raise exception 'Other owner could write';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.mixed_owner'),true);
 begin
  perform pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a,b||'{"expected_stock":0}'::jsonb));
  raise exception 'Stale stock was accepted';
 exception when invalid_parameter_value then null; end;
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=p.crate_type_id) is distinct from 2
 or exists(select from public.products where business_id=d and catalogue_product_id=big_ice) then
  raise exception 'First drink survived a failed second line';
 end if;
 begin
  perform pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a,b-'full_crates_out'));
  raise exception 'Missing explicit stocked empties were accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like '%actual number of full empties%' then raise; end if;
 end;
 r:=pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a,b));
 select * into strict q from public.products where business_id=d and catalogue_product_id=big_ice;
 if r->>'total'<>'35450' or jsonb_array_length(r->'lines')<>2 or q.crate_type_id<>p.crate_type_id or q.is_active
   or (select total_bottles from public.stock where business_id=d and product_id=q.id) is distinct from 12
   or (select total_bottles from public.stock where business_id=d and product_id=p.id) is distinct from 36
   or not r->'lines' @> jsonb_build_array(jsonb_build_object('name','Big Ice','fullCratesOut',1))
 or public.commit_stock_delivery_attempt(d,req) is distinct from r
 or pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a,b)) is distinct from r
 or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=p.crate_type_id) is distinct from 1 then
   raise exception 'Incorrect stock or split or non-idempotent receipt %',r;
 end if;
 begin
  perform public.receive_business_stock(d,gen_random_uuid(),q.id,1,12,1,12,q.crate_type_id,dt);
  raise exception 'Direct inactive purchase-only receive was accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Drink is no longer available%' then raise; end if;
 end;
 begin
  perform pg_temp.mixed_test_attempt(d,req,dt,jsonb_build_array(a||'{"cost_per_crate":16860}'::jsonb,b));
  raise exception 'Changed request was accepted';
 exception when invalid_parameter_value then null; end;
end
$test$;
rollback;
