-- Owner-confirmed setup choices, not operational products or inventory.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_drink_selection (
 business_id uuid primary key references private.businesses(id),
 catalogue_ids uuid[] not null check(cardinality(catalogue_ids) between 1 and 250),
 revision uuid not null default gen_random_uuid(),
 saved_by uuid not null references auth.users(id),
 saved_at timestamptz not null default clock_timestamp()
);
alter table private.depot_opening_drink_selection enable row level security;
revoke all on private.depot_opening_drink_selection from public,anon,authenticated,service_role;

create function public.read_depot_opening_drink_selection(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $read$
declare selection private.depot_opening_drink_selection%rowtype;
begin
 if not private.owns_new_business(p_business_id)
 or not exists(select 1 from private.businesses b where b.id=p_business_id and b.status='setup')
 or not exists(select 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id)
 then return null; end if;
 select * into selection from private.depot_opening_drink_selection where business_id=p_business_id;
 return jsonb_build_object('ids',coalesce(to_jsonb(selection.catalogue_ids),'[]'::jsonb),'revision',selection.revision);
end;
$read$;
revoke all on function public.read_depot_opening_drink_selection(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_opening_drink_selection(uuid) to authenticated;

create function public.save_depot_opening_drink_selection(p_business_id uuid,p_revision uuid,p_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path=''
as $save$
declare prior private.depot_opening_drink_selection%rowtype; next_ids uuid[];
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
 and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Drink selection not available' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if p_ids is null or array_ndims(p_ids) is distinct from 1 or cardinality(p_ids) not between 1 and 250
 or (select count(distinct id) from unnest(p_ids) ids(id))<>cardinality(p_ids)
 or exists(select 1 from unnest(p_ids) ids(id) where not exists (
   select 1 from public.product_catalogue p where p.id=ids.id
 ) or exists (
   select 1 from public.products p where p.business_id=p_business_id and p.catalogue_product_id=ids.id
 ))
 then raise exception 'Invalid drink choices' using errcode='22023'; end if;
 select * into prior from private.depot_opening_drink_selection where business_id=p_business_id for update;
 if prior.revision is distinct from p_revision then raise exception 'Drink choices changed elsewhere' using errcode='40001'; end if;
 select array_agg(id order by id) into next_ids from unnest(p_ids) ids(id);
 if prior.catalogue_ids is distinct from next_ids then
  insert into private.depot_opening_drink_selection(business_id,catalogue_ids,saved_by)
  values(p_business_id,next_ids,auth.uid())
  on conflict(business_id) do update set catalogue_ids=excluded.catalogue_ids,revision=gen_random_uuid(),
    saved_by=excluded.saved_by,saved_at=clock_timestamp();
 end if;
 return public.read_depot_opening_drink_selection(p_business_id);
end;
$save$;
revoke all on function public.save_depot_opening_drink_selection(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.save_depot_opening_drink_selection(uuid,uuid,uuid[]) to authenticated;
commit;
