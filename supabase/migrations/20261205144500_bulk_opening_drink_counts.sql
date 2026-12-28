-- Capture filled drinks together; do not count, assign, or settle empties.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create table private.depot_bulk_drink_gate (
 singleton boolean primary key default true check(singleton),
 business_id uuid references private.businesses(id),
 enabled boolean not null default false,
 check(not enabled or business_id is not null)
);
insert into private.depot_bulk_drink_gate(singleton) values(true);
create table private.depot_bulk_drink_counts (
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 reference_version integer,
 crate_code text,
 pockets integer check(pockets between 1 and 120),
 full_crates integer check(full_crates>=0),
 loose_bottles integer not null check(loose_bottles>=0),
 counted_by uuid not null references auth.users(id),
 counted_at timestamptz not null default now(),
 primary key(business_id,catalogue_id),
 foreign key(reference_version,catalogue_id)
  references private.crate_reference_drinks(version,catalogue_id),
 foreign key(reference_version,crate_code)
  references private.crate_reference_types(version,code),
 check(num_nonnulls(reference_version,crate_code,pockets,full_crates) in (0,4)),
 check(full_crates::bigint*pockets+loose_bottles<=2147483647)
);
alter table private.depot_bulk_drink_gate enable row level security;
alter table private.depot_bulk_drink_counts enable row level security;
revoke all on private.depot_bulk_drink_gate,private.depot_bulk_drink_counts
 from public,anon,authenticated,service_role;

-- Use exact shared reference mappings for counting only. This does not
-- promote any drink to setup-ready, grant a crate swap, or post stock.
create function private.bulk_opening_drink_options()
returns table (catalogue_id uuid,version integer,crate_code text,pockets integer)
language sql stable set search_path=''
as $fn$
 select d.catalogue_id,d.version,d.crate_code,c.pockets
 from private.crate_reference_drinks d
 join private.crate_reference_types c on (c.version,c.code)=(d.version,d.crate_code)
 join public.product_catalogue p on p.id=d.catalogue_id
 where d.version=(select max(cr.version) from private.crate_reference_releases cr)
   and c.pockets is not null
$fn$;
revoke all on function private.bulk_opening_drink_options() from public,anon,authenticated,service_role;

create function public.read_depot_bulk_drink_counts(p_business_id uuid)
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
   select catalogue_id,reference_version,crate_code,pockets,full_crates,loose_bottles
   from private.depot_bulk_drink_counts where business_id=p_business_id
   union all
   select catalogue_id,reference_version,crate_code,pockets,full_crates,loose_bottles
   from private.depot_preprice_opening where business_id=p_business_id and product_id is null
  ), options as (select * from private.bulk_opening_drink_options())
  select coalesce(jsonb_agg(jsonb_build_object(
    'catalogueId',p.id,'pockets',case when d.catalogue_id is not null then d.pockets else o.pockets end,
    'ready',o.catalogue_id is not null,
    'fullCrates',d.full_crates,'looseBottles',d.loose_bottles,
    'needsMappingReview',d.catalogue_id is not null and (d.pockets is null or
      (d.reference_version,d.crate_code,d.pockets) is distinct from (o.version,o.crate_code,o.pockets))
  ) order by p.name,p.id),'[]'::jsonb)
  from public.product_catalogue p
  left join prior_counts d on d.catalogue_id=p.id
  left join options o on o.catalogue_id=p.id
 );
end;
$fn$;
revoke all on function public.read_depot_bulk_drink_counts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_bulk_drink_counts(uuid) to authenticated;

create function public.save_depot_bulk_drink_counts(p_business_id uuid,p_lines jsonb)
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
  select * into mapping from private.bulk_opening_drink_options() o where o.catalogue_id=id;
  if not exists (select 1 from public.product_catalogue p where p.id=(line->>'id')::uuid)
     or (mapping.pockets is null) <> (f is null)
     or f::bigint*mapping.pockets+l>2147483647 then
   raise exception 'Unknown drink, count too large or packaging changed' using errcode='22023';
  end if;
  select reference_version,crate_code,pockets,full_crates,loose_bottles into old
  from (
   select reference_version,crate_code,pockets,full_crates,loose_bottles from private.depot_bulk_drink_counts
     where business_id=p_business_id and catalogue_id=id
   union all
   select reference_version,crate_code,pockets,full_crates,loose_bottles from private.depot_preprice_opening
     where business_id=p_business_id and catalogue_id=id
  ) counts;
  if found then
   if (old.reference_version,old.crate_code,old.pockets,old.full_crates,old.loose_bottles)
    is distinct from (mapping.version,mapping.crate_code,mapping.pockets,f,l) then
    raise exception 'A saved count or its packaging changed; no entries were overwritten' using errcode='22023';
   end if;
  else
   insert into private.depot_bulk_drink_counts(business_id,catalogue_id,reference_version,
      crate_code,pockets,full_crates,loose_bottles,counted_by)
   values(p_business_id,id,mapping.version,mapping.crate_code,mapping.pockets,f,l,auth.uid());
  end if;
 end loop;
 return public.read_depot_bulk_drink_counts(p_business_id);
end;
$fn$;
revoke all on function public.save_depot_bulk_drink_counts(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_depot_bulk_drink_counts(uuid,jsonb) to authenticated;

-- Stop stale pages from recording drink-specific empties in the replacement
-- pilot. Keep existing reads/records available elsewhere. Hold the gate row
-- while an old write runs, so activation cannot race an old submission.
do $guards$
declare
 src text:=pg_get_functiondef('public.save_depot_preprice_opening(uuid,uuid,text,integer,integer)'::regprocedure);
 anchor constant text:=' -- Same business/assortment lock as the existing trusted price writer.';
 readiness text:=pg_get_functiondef('public.preview_business_opening_readiness(uuid)'::regprocedure);
 final_guard constant text:='and not exists(
  select 1 from private.depot_preprice_opening where business_id=p_business_id and product_id is null);';
begin
 if src is null or (length(src)-length(replace(src,anchor,'')))/length(anchor)<>1
    or readiness is null or (length(readiness)-length(replace(readiness,final_guard,'')))/length(final_guard)<>1 then
  raise exception 'Opening writer or readiness drift';
 end if;
 execute replace(src,anchor,$new$ perform 1 from private.depot_bulk_drink_gate where singleton for share;
 if exists(select 1 from private.depot_bulk_drink_gate where singleton and enabled and business_id=p_business_id) then
   raise exception 'Use the depot drink count list instead' using errcode='42501';
 end if;
$new$||anchor);
 execute replace(readiness,final_guard,trim(trailing ';' from final_guard)||'
  and not exists(select 1 from private.depot_bulk_drink_counts where business_id=p_business_id);');
end;
$guards$;
commit;
