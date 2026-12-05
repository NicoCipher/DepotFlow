-- Provisional opening observations only. Never turn an extras count into a return set.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_returns (
 business_id uuid primary key references private.businesses(id),
 reference_version integer not null references private.crate_reference_releases(version),
 counts jsonb not null,
 revision uuid not null default gen_random_uuid(),
 counted_by uuid not null references auth.users(id),
 counted_at timestamptz not null default clock_timestamp()
);
alter table private.depot_opening_returns enable row level security;
revoke all on private.depot_opening_returns from public,anon,authenticated,service_role;

create function private.opening_return_options(p_version integer)
returns table(key text, brewery text, kind text, label text)
language sql stable set search_path=''
as $options$
 with crates as (
  select c.code,case c.brewery when 'International Breweries' then 'IB' when 'Guinness' then 'GN' else c.brewery end brewery,
   c.label,coalesce(c.pockets,(
    select min(p.units) from private.crate_reference_drinks d
    join private.depot_opening_count_packs p on p.catalogue_id=d.catalogue_id and p.kind='crate'
    where d.version=c.version and d.crate_code=c.code
    having count(distinct p.units)=1
   )) pockets
  from private.crate_reference_types c where c.version=p_version
 ), mapped as (
  select c.*,d.catalogue_id,p.name
  from private.crate_reference_drinks d
  join crates c on c.code=d.crate_code
  join public.product_catalogue p on p.id=d.catalogue_id
  where d.version=p_version
 ), loose as (
  select m.catalogue_id,m.brewery,m.name from mapped m
  union all
  select p.id,coalesce(p.manufacturer,'IB'),p.name
  from private.depot_opening_count_packs k join public.product_catalogue p on p.id=k.catalogue_id
  where k.kind='crate' and (p.manufacturer in ('NB','GN') or (p.manufacturer is null and p.name='Budweiser'))
    and not exists(select 1 from mapped m where m.catalogue_id=p.id)
 )
 select 'crate:'||c.code,c.brewery,'crate',c.label||' · '||c.pockets||' pockets' from crates c where c.pockets is not null
 union all
 select 'bottle:'||l.catalogue_id,l.brewery,'bottle',case l.name when 'Radler' then 'Star Radler' else l.name end from loose l
 union all
 -- One observed complete-crate total per brewery. It says nothing about
 -- pack sizes, individual bottle identity, or operational exchange eligibility.
 select 'complete:'||lower(b.code),b.code,'complete',b.label
 from (values ('NB','Nigerian Breweries'),('IB','International Breweries'),('GN','Guinness')) b(code,label)
$options$;
revoke all on function private.opening_return_options(integer) from public,anon,authenticated,service_role;

create function public.read_depot_opening_returns(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $read$
declare prior private.depot_opening_returns%rowtype; current_version integer;
begin
 if public.read_opening_brewery_empties(p_business_id) is null then return null; end if;
 select max(version) into current_version from private.crate_reference_releases;
 select * into prior from private.depot_opening_returns where business_id=p_business_id;
 return jsonb_build_object('version',coalesce(prior.reference_version,current_version),
  'revision',prior.revision,'counts',coalesce(prior.counts,'{}'::jsonb),
  'legacyNeedsRecount',exists(select 1 from private.depot_opening_brewery_empties where business_id=p_business_id) and prior.revision is null,
  'options',(select coalesce(jsonb_agg(to_jsonb(o) order by o.kind,o.label,o.key),'[]'::jsonb)
    from private.opening_return_options(coalesce(prior.reference_version,current_version)) o));
end;
$read$;
revoke all on function public.read_depot_opening_returns(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_opening_returns(uuid) to authenticated;

create function public.save_depot_opening_returns(p_business_id uuid,p_version integer,p_revision uuid,p_counts jsonb)
returns jsonb language plpgsql volatile security definer set search_path=''
as $save$
declare prior jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
 and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Returns count not available' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 prior:=public.read_depot_opening_returns(p_business_id);
 if prior is null then raise exception 'Count drinks before returns' using errcode='42501'; end if;
 if (prior->>'revision')::uuid is distinct from p_revision or (prior->>'version')::integer is distinct from p_version then
  raise exception 'Counts changed in another tab' using errcode='40001';
 end if;
 if jsonb_typeof(p_counts) is distinct from 'object' or p_counts='{}'::jsonb or octet_length(p_counts::text)>20000
 or exists(select 1 from jsonb_each(p_counts) b where b.key not in ('NB','IB','GN') or jsonb_typeof(b.value)<>'object')
 then raise exception 'Invalid brewery counts' using errcode='22023'; end if;
 if exists(
  select 1 from jsonb_each(p_counts) b cross join lateral jsonb_each(b.value) l
  left join private.opening_return_options(p_version) o on o.key=l.key and o.brewery=b.key
  where o.key is null or jsonb_typeof(l.value)<>'number' or l.value::text !~ '^[1-9][0-9]{0,8}$'
 ) then raise exception 'Invalid return count or package' using errcode='22023'; end if;
 -- Saving one brewery must leave all saved breweries present; correct to zero explicitly.
 if exists(select 1 from jsonb_object_keys(prior->'counts') x(code) where not(p_counts ? x.code))
 then raise exception 'Keep or correct saved brewery counts' using errcode='22023'; end if;
 if prior->'counts' is distinct from p_counts then
  insert into private.depot_opening_returns(business_id,reference_version,counts,counted_by)
   values(p_business_id,p_version,p_counts,auth.uid())
  on conflict(business_id) do update set counts=excluded.counts,revision=gen_random_uuid(),
   counted_by=excluded.counted_by,counted_at=clock_timestamp();
 end if;
 return public.read_depot_opening_returns(p_business_id);
end;
$save$;
revoke all on function public.save_depot_opening_returns(uuid,integer,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_depot_opening_returns(uuid,integer,uuid,jsonb) to authenticated;
commit;
