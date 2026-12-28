-- Opening drink corrections only; retain both the original and any corrections.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_count_corrections (
 id bigint generated always as identity primary key,
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 revision uuid not null unique default gen_random_uuid(),
 previous_revision uuid not null,
 old_full integer check(old_full>=0),
 old_loose integer not null check(old_loose>=0),
 new_full integer check(new_full>=0),
 new_loose integer not null check(new_loose>=0),
 actor_id uuid not null references auth.users(id),
 corrected_at timestamptz not null default clock_timestamp(),
 check((old_full is null)=(new_full is null))
);
create index depot_opening_count_corrections_latest
 on private.depot_opening_count_corrections(business_id,catalogue_id,id desc);
alter table private.depot_opening_count_corrections enable row level security;
revoke all on private.depot_opening_count_corrections from public,anon,authenticated,service_role;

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
    'fullCrates',case when e.revision is null then d.full_crates else e.new_full end,
    'looseBottles',coalesce(e.new_loose,d.loose_bottles),
    'editRevision',case when d.catalogue_id is not null then coalesce(e.revision,p.id) end,
    'needsMappingReview',d.catalogue_id is not null and (d.pockets is null or
      (d.reference_version,d.crate_code,d.pockets,d.count_pack_kind) is distinct from (o.version,o.crate_code,o.pockets,o.count_pack_kind))
  ) order by p.name,p.id),'[]'::jsonb)
  from public.product_catalogue p
  left join prior_counts d on d.catalogue_id=p.id
  left join options o on o.catalogue_id=p.id
  left join lateral (
   select r.revision,r.new_full,r.new_loose from private.depot_opening_count_corrections r
   where r.business_id=p_business_id and r.catalogue_id=d.catalogue_id
   order by r.id desc limit 1
  ) e on true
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
  if exists(select 1 from private.depot_opening_count_corrections r
    where r.business_id=p_business_id and r.catalogue_id=(line->>'id')::uuid) then
   raise exception 'Use Edit count for this saved drink' using errcode='22023';
  end if;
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

create function public.correct_depot_bulk_drink_count(
 p_business_id uuid,p_catalogue_id uuid,p_expected_revision uuid,p_full integer,p_loose integer
) returns jsonb language plpgsql volatile security definer set search_path=''
as $correct$
declare
 previous jsonb;
 old_f integer;
 old_l integer;
 pack integer;
 rev uuid;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
    and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Drink counts are not available' using errcode='42501'; end if;
 -- Original saves and corrections serialize on the same depot lock.
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select x into previous from jsonb_array_elements(public.read_depot_bulk_drink_counts(p_business_id)) x
  where x->>'catalogueId'=p_catalogue_id::text and x->>'editRevision' is not null;
 if not found then raise exception 'No editable opening count for this drink' using errcode='42501'; end if;
 rev:=(previous->>'editRevision')::uuid;
 if p_expected_revision is distinct from rev then
  raise exception 'Count has changed; reload before editing' using errcode='40001';
 end if;
 old_f:=(previous->>'fullCrates')::integer;
 old_l:=(previous->>'looseBottles')::integer;
 pack:=(previous->>'pockets')::integer;
 if p_loose is null or p_loose<0 or p_full<0 or (p_full is null)<>(pack is null)
    or p_full::bigint*pack+p_loose>2147483647 then
  raise exception 'Enter valid counts in the saved pack format' using errcode='22023';
 end if;
 if (old_f,old_l) is distinct from (p_full,p_loose) then
  insert into private.depot_opening_count_corrections(business_id,catalogue_id,previous_revision,
    old_full,old_loose,new_full,new_loose,actor_id)
  values(p_business_id,p_catalogue_id,rev,old_f,old_l,p_full,p_loose,auth.uid())
  returning revision into rev;
 end if;
 return jsonb_build_object('editRevision',rev);
end;
$correct$;
revoke all on function public.correct_depot_bulk_drink_count(uuid,uuid,uuid,integer,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.correct_depot_bulk_drink_count(uuid,uuid,uuid,integer,integer) to authenticated;
commit;
