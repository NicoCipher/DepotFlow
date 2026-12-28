-- Count-only packaging; no return compatibility, deposits or operational stock.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_count_packs (
 catalogue_id uuid primary key references public.product_catalogue(id),
 kind text not null check(kind in ('crate','carton_cans','pack_bottles')),
 units integer not null check(units between 1 and 120),
 evidence text not null check(length(evidence)>0),
 unique(catalogue_id,kind,units)
);
alter table private.depot_opening_count_packs enable row level security;
revoke all on private.depot_opening_count_packs from public,anon,authenticated,service_role;

do $seed$
declare n integer;
begin
 insert into private.depot_opening_count_packs(catalogue_id,kind,units,evidence)
 select p.id,v.kind,v.units,v.evidence from (values
  ('Gulder','NB','crate',12,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Heineken','NB','crate',12,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Legend','NB','crate',12,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Turbo','NB','crate',12,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Budweiser',null,'crate',12,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Medium Heineken','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Maltina','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Fayrouz','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Desperados','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Goldberg Black','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Medium Legend','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Small Turbo','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Tiger','NB','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Medium Stout','GN','crate',20,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Amstel','NB','crate',24,'Owner confirmed exact catalogue row, 2026-12-05; counting only'),
  ('Amstel Can','NB','carton_cans',24,'https://www.classicmartng.com/products'),
  ('Desperados Can','NB','carton_cans',24,'https://www.classicmartng.com/products'),
  ('Maltina Can','NB','carton_cans',24,'https://www.classicmartng.com/products'),
  ('Fayrouz Can','NB','carton_cans',24,'https://www.malexchloglobal.com/'),
  ('Goldberg Can','NB','carton_cans',24,'https://wigmorewholesale.com/product/goldberg-beer-per-carton-can-50cl'),
  ('Heineken Can','NB','carton_cans',24,'https://www.shopperswarehouse.com/brands/nigerian-breweries'),
  ('Malta Can','GN','carton_cans',24,'https://www.konga.com/merchant/251132'),
  ('Stout Can','GN','carton_cans',24,'https://www.konga.com/merchant/251132'),
  ('Maltina PET 33cl','NB','pack_bottles',12,'https://bottlesandglasses.com.ng/maltina-pet-33cl-pack-x12/'),
  ('Maltina PET 50cl','NB','pack_bottles',12,'https://www.classicmartng.com/products')
 ) v(name,manufacturer,kind,units,evidence)
 join public.product_catalogue p on p.manufacturer is not distinct from v.manufacturer and (
  p.name=v.name
  -- The pre-merge disposable baseline has the two exact bottled rows from
  -- 20261001022503; production has only the canonical plural NB row.
  or (v.name='Desperados' and v.manufacturer='NB' and p.name='Desperado'
    and not exists(select 1 from public.product_catalogue x where x.name='Desperados' and x.manufacturer='NB')
    and exists(select 1 from public.product_catalogue x where x.name='Desperados' and x.manufacturer is null))
 );
 get diagnostics n=row_count;
 if n<>25 then raise exception 'Expected 25 exact count-pack mappings, got %',n; end if;
end;
$seed$;

alter table private.depot_bulk_drink_counts
 add column count_pack_kind text,
 drop constraint depot_bulk_drink_counts_check,
 add constraint depot_bulk_drink_counts_pack_shape check(
  (count_pack_kind is null and num_nonnulls(reference_version,crate_code,pockets,full_crates) in (0,4))
  or (count_pack_kind is not null and reference_version is null and crate_code is null
      and pockets is not null and full_crates is not null)
 ),
 add foreign key(catalogue_id,count_pack_kind,pockets)
  references private.depot_opening_count_packs(catalogue_id,kind,units);

-- Exact existing crate rules stay authoritative. An opening-only pack is a
-- separate fallback, never an exchange or price/return setup mapping.
create function private.depot_opening_count_options()
returns table(catalogue_id uuid,version integer,crate_code text,pockets integer,count_pack_kind text)
language sql stable set search_path=''
as $opts$
 with reference as (select * from private.bulk_opening_drink_options())
 select r.catalogue_id,r.version,r.crate_code,r.pockets,null::text from reference r
 union all
 select p.catalogue_id,null::integer,null::text,p.units,p.kind
 from private.depot_opening_count_packs p
 where not exists(select 1 from reference r where r.catalogue_id=p.catalogue_id)
$opts$;
revoke all on function private.depot_opening_count_options() from public,anon,authenticated,service_role;

create or replace function public.read_depot_bulk_drink_counts(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $fn$
begin
 if not private.owns_new_business(p_business_id) or not exists(
    select 1 from private.businesses b where b.id=p_business_id and b.status='setup')
    or not exists(select 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id)
    or not exists(select 1 from private.business_physical_opening_gate where enabled)
    or exists(select 1 from public.products p where p.business_id=p_business_id)
    or exists(select 1 from public.crate_types c where c.business_id=p_business_id)
    or exists(select 1 from private.depot_preprice_opening o where o.business_id=p_business_id and o.empty_crates is not null)
 then return null; end if;
 return (
  with prior_counts as (
   select catalogue_id,reference_version,crate_code,pockets,full_crates,loose_bottles,count_pack_kind
   from private.depot_bulk_drink_counts where business_id=p_business_id
   union all
   select catalogue_id,reference_version,crate_code,pockets,full_crates,loose_bottles,null::text
   from private.depot_preprice_opening where business_id=p_business_id and product_id is null
  ), options as (select * from private.depot_opening_count_options())
  select coalesce(jsonb_agg(jsonb_build_object(
    'catalogueId',p.id,'pockets',case when d.catalogue_id is not null then d.pockets else o.pockets end,
    'ready',o.catalogue_id is not null,
    'countPackKind',case when d.catalogue_id is not null then d.count_pack_kind else o.count_pack_kind end,
    'fullCrates',d.full_crates,'looseBottles',d.loose_bottles,
    'needsMappingReview',d.catalogue_id is not null and (d.pockets is null or
      (d.reference_version,d.crate_code,d.pockets,d.count_pack_kind) is distinct from (o.version,o.crate_code,o.pockets,o.count_pack_kind))
  ) order by p.name,p.id),'[]'::jsonb)
  from public.product_catalogue p
  left join prior_counts d on d.catalogue_id=p.id
  left join options o on o.catalogue_id=p.id
 );
end;
$fn$;
revoke all on function public.read_depot_bulk_drink_counts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_bulk_drink_counts(uuid) to authenticated;

create or replace function public.save_depot_bulk_drink_counts(p_business_id uuid,p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path=''
as $fn$
declare line jsonb; id uuid; f integer; l integer; mapping record; old record;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
   where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
     and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Drink counts are not available' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if public.read_depot_bulk_drink_counts(p_business_id) is null then
   raise exception 'Drink counts are not available' using errcode='42501';
 end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 250 then
  raise exception 'Enter between 1 and 250 drink counts' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_lines) as entry(value) group by entry.value->>'id' having count(*)>1) then
  raise exception 'A drink appears twice in this count' using errcode='22023';
 end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  if coalesce(line->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     or (jsonb_typeof(line->'full') is distinct from 'null' and
       (jsonb_typeof(line->'full') is distinct from 'number' or coalesce(line->>'full','') !~ '^[0-9]{1,10}$'))
     or jsonb_typeof(line->'loose') is distinct from 'number'
     or coalesce(line->>'loose','') !~ '^[0-9]{1,10}$'
     or (line->>'full')::numeric>2147483647 or (line->>'loose')::numeric>2147483647 then
    raise exception 'Enter valid whole bottles and crates' using errcode='22023';
  end if;
  id:=(line->>'id')::uuid; f:=(line->>'full')::integer; l:=(line->>'loose')::integer;
  select * into mapping from private.depot_opening_count_options() o where o.catalogue_id=id;
  if not exists (select 1 from public.product_catalogue p where p.id=(line->>'id')::uuid)
     or (mapping.pockets is null) <> (f is null)
     or (mapping.count_pack_kind is not null and
       ((line->>'packKind') is distinct from mapping.count_pack_kind
        or (line->>'packSize') is distinct from mapping.pockets::text))
     or (mapping.count_pack_kind is null and (line->>'packKind') is not null)
     or f::bigint*mapping.pockets+l>2147483647 then
   raise exception 'Unknown drink, count too large or packaging changed' using errcode='22023';
  end if;
  select reference_version,crate_code,pockets,full_crates,loose_bottles,count_pack_kind into old
  from (
   select reference_version,crate_code,pockets,full_crates,loose_bottles,count_pack_kind from private.depot_bulk_drink_counts
     where business_id=p_business_id and catalogue_id=id
   union all
   select reference_version,crate_code,pockets,full_crates,loose_bottles,null::text from private.depot_preprice_opening
     where business_id=p_business_id and catalogue_id=id
  ) counts;
  if found then
   if (old.reference_version,old.crate_code,old.pockets,old.full_crates,old.loose_bottles,old.count_pack_kind)
    is distinct from (mapping.version,mapping.crate_code,mapping.pockets,f,l,mapping.count_pack_kind) then
    raise exception 'A saved count or its packaging changed; no entries were overwritten' using errcode='22023';
   end if;
  else
   insert into private.depot_bulk_drink_counts(business_id,catalogue_id,reference_version,
      crate_code,pockets,full_crates,loose_bottles,counted_by,count_pack_kind)
   values(p_business_id,id,mapping.version,mapping.crate_code,mapping.pockets,f,l,auth.uid(),mapping.count_pack_kind);
  end if;
 end loop;
 return public.read_depot_bulk_drink_counts(p_business_id);
end;
$fn$;
revoke all on function public.save_depot_bulk_drink_counts(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_depot_bulk_drink_counts(uuid,jsonb) to authenticated;

commit;
