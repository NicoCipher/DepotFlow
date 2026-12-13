-- Disposable checkout browser lane only; the caller verifies exact loopback services.
begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e2258000-0000-4000-9000-000000000112','a7300000-0000-4000-9000-000000000001','Synthetic regular NB repeat guard','NB',12,'nb12',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001','e2258000-0000-4000-9000-000000000112',max(version),'nb12' from private.crate_reference_releases;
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
 medium uuid:=(select id from public.product_catalogue where name='Medium Heineken');
 req uuid:=gen_random_uuid();
 pool_before integer:=coalesce((public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer,0);
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 r jsonb;
begin
 perform public.record_customer_empty_intake(d,c,gen_random_uuid(),dt,'[{"brewery":"NB","quantity":5}]','[]','[]','[]');
 r:=public.record_first_medium_nb_pool_purchase(d,req,medium,dt,2,18350,20,2,pool_before+5);
 if r->>'total'<>'36700' or r#>>'{lines,0,breweryReturnsOut}'<>'2'
   or (public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer is distinct from pool_before+3
 then raise exception 'Browser fixture is not at the expected first receipt boundary'; end if;
end;
$test$;
commit;
