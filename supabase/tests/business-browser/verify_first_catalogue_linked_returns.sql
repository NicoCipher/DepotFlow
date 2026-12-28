begin;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $missing$
begin
  if exists(select from public.product_catalogue c cross join lateral private.first_catalogue_purchase_identity('a7300000-0000-4000-9000-000000000001',c.id) r
    where c.name in ('Big Ice','Origin','Radler')) then raise exception 'Missing crate link admitted'; end if;
end;
$missing$;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy) values
 ('e1322000-0000-4000-9000-000000000109','a7300000-0000-4000-9000-000000000001','Synthetic Guinness 12','Guinness',12,'gn12',false),
 ('e1322000-0000-4000-9000-000000000110','a7300000-0000-4000-9000-000000000001','Synthetic Radler 20','NB',20,'nb-radler20',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links (business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001',v.id,(select max(version) from private.crate_reference_releases),v.code
from (values ('e1322000-0000-4000-9000-000000000109'::uuid,'gn12'),('e1322000-0000-4000-9000-000000000110'::uuid,'nb-radler20')) v(id,code);
set local role authenticated;
do $linked$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 today date:=(now() at time zone 'Africa/Lagos')::date;
 item record; req uuid; result jsonb; catalogue uuid; product uuid;
begin
 for item in select * from (values ('Big Ice',12,'e1322000-0000-4000-9000-000000000109'::uuid),('Origin',12,'e1322000-0000-4000-9000-000000000109'::uuid),('Radler',20,'e1322000-0000-4000-9000-000000000110'::uuid)) t(name,units,crate)
 loop
   select c.id into strict catalogue from public.product_catalogue c where c.name=item.name;
   if not public.first_catalogue_purchase_options(d) @> jsonb_build_array(jsonb_build_object('id',catalogue,'units',item.units,'ready',true,'alreadySetUp',false)) then
     raise exception '% missing from scoped purchase options',item.name; end if;
   req:=gen_random_uuid();
   begin
     perform public.record_first_catalogue_purchase(d,req,catalogue,today,1,1000,item.units+1,0);
     raise exception 'Wrong pack admitted';
   exception when invalid_parameter_value then null; end;
   result:=public.record_first_catalogue_purchase(d,req,catalogue,today,1,1000,item.units,0);
   product:=(result#>>'{lines,0,productId}')::uuid;
   if not exists(select from public.products p join public.stock s on (s.product_id,s.business_id)=(p.id,p.business_id)
      where p.id=product and p.business_id=d and p.crate_type_id=item.crate and p.bottle_type=item.name
       and p.purchase_only and not p.is_active and s.total_bottles=item.units)
      or public.record_first_catalogue_purchase(d,req,catalogue,today,1,1000,item.units,0) is distinct from result
   then raise exception '% lost its own bottle identity or stock idempotency',item.name; end if;
 end loop;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
   perform public.first_catalogue_purchase_options(d);
   raise exception 'Cross-depot read accepted';
 exception when insufficient_privilege then null; end;
 raise notice 'PASS: Big Ice, Origin and Radler use exact physical links and stay separate and purchase-only.';
end;
$linked$;
rollback;
