-- Two different authorized owners; no stock, purchase, or crate created on read.
begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000002',enabled=true where singleton;
select set_config('test.clean_depot_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
select set_config('test.other_depot_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.clean_depot_owner'),true);
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000002';
 other constant uuid:='a7300000-0000-4000-9000-000000000001';
 big_ice uuid:=(select id from public.product_catalogue where name='Big Ice');
 origin uuid:=(select id from public.product_catalogue where name='Origin');
 unknown_sku uuid:=(select id from public.product_catalogue where name='Ice Black');
 req uuid:=gen_random_uuid();
 first_receipt jsonb;
 next_receipt jsonb;
 crate uuid;
 before_crates bigint:=(select count(*) from public.crate_types where business_id=d);
 before_drinks bigint:=(select count(*) from public.products where business_id=d);
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 opts jsonb;
begin
 if exists(select 1 from public.crate_types where business_id=d and empty_family='Guinness') then
   raise exception 'Test depot already has a Guinness crate';
 end if;
 opts:=public.first_catalogue_purchase_options(d);
 if not opts @> jsonb_build_array(jsonb_build_object('id',big_ice,'units',12,'ready',true,'alreadySetUp',false))
      or exists(select 1 from jsonb_array_elements(opts) p where p->>'id'=unknown_sku::text and p->>'ready'='true') then
   raise exception 'Verified Big Ice blocked or unverified Ice Black enabled: %',opts;
 end if;
 if before_crates<>(select count(*) from public.crate_types where business_id=d)
     or before_drinks<>(select count(*) from public.products where business_id=d) then
   raise exception 'Reading the catalogue wrote inventory data';
 end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.other_depot_owner'),true);
 begin
   perform public.record_first_catalogue_purchase(d,req,big_ice,dt,2,16750,12,0);
   raise exception 'A different owner could materialize a crate';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub',current_setting('test.clean_depot_owner'),true);
 first_receipt:=public.record_first_catalogue_purchase(d,req,big_ice,dt,2,16750,12,0);
 if first_receipt is distinct from public.record_first_catalogue_purchase(d,req,big_ice,dt,2,16750,12,0)
    or first_receipt->>'total'<>'33500' then raise exception 'First purchase did not replay as one receipt'; end if;
 select p.crate_type_id into strict crate from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
   where p.business_id=d and p.catalogue_product_id=big_ice and p.purchase_only and not p.is_active
     and p.bottle_type='Big Ice' and s.total_bottles=24;
 next_receipt:=public.record_first_catalogue_purchase(d,gen_random_uuid(),origin,dt,1,9200,12,0);
 if next_receipt->>'total'<>'9200' or not exists(select from public.products
     where business_id=d and catalogue_product_id=origin and crate_type_id=crate and bottle_type='Origin')
     or before_crates+1<>(select count(*) from public.crate_types where business_id=d)
     or exists(select from public.products where business_id=other and crate_type_id=crate) then
   raise exception 'A second mapped drink duplicated a crate or crossed depots';
 end if;
end
$test$;
reset role;
-- Simulate a later centrally curated pack. No receiving code or depot setup
-- changes are needed: publishing the verified catalogue rule is sufficient.
update private.crate_reference_drinks d set receive_ready=true
  from public.product_catalogue sku
  where sku.id=d.catalogue_id and sku.name='Goldberg' and sku.manufacturer='NB'
    and d.version=(select max(version) from private.crate_reference_releases);
set local role authenticated;
do $newly_published$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000002';
 sku uuid:=(select id from public.product_catalogue where name='Goldberg' and manufacturer='NB');
begin
 if not public.first_catalogue_purchase_options(d) @>
  jsonb_build_array(jsonb_build_object('id',sku,'units',12,'ready',true)) then
   raise exception 'A centrally published pack still requires a per-depot allowlist';
 end if;
 perform public.record_first_catalogue_purchase(d,gen_random_uuid(),sku,(now() at time zone 'Africa/Lagos')::date,1,9200,12,0);
 if not exists(select 1 from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
  where p.business_id=d and p.catalogue_product_id=sku and p.purchase_only and not p.is_active and s.total_bottles=12) then
  raise exception 'A centrally published pack is not receivable through the shared writer';
 end if;
end
$newly_published$;
rollback;
