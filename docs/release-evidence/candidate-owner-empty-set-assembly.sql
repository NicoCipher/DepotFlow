-- Disposable rehearsal only. Requires the private assembly candidate.
-- This file grants only the three owner-checked entry points; private data and
-- the private writer remain inaccessible to browser roles. Enables no depot.
begin;
set local lock_timeout='5s';

create function public.review_owner_empty_set_assembly(p_business uuid,p_product uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $review$
declare
  v_actor uuid:=auth.uid();
  v_preview jsonb;
begin
  if not exists (
    select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join private.empty_set_assembly_gates g on g.business_id=b.id and g.enabled
    where m.business_id=p_business and m.user_id=v_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
  ) then raise exception 'Empty set assembly unavailable' using errcode='42501'; end if;

  -- A recorded typed count is only an upper bound. Do not advertise these
  -- as verified bare shells or count the separate checkout reserve.
  select jsonb_build_object(
    'productId',p.id,'crateTypeId',c.id,'bottleType',p.bottle_type,'pockets',c.pocket_count,
    'typedCrates',cs.quantity,'crateRevision',cs.packing_count_revision::text,
    'looseBottles',bs.quantity,'businessDate',(now() at time zone 'Africa/Lagos')::date
  ) into v_preview
  from public.products p
  join public.crate_types c on c.id=p.crate_type_id and c.business_id=p.business_id
  join public.empty_crate_stock cs on cs.crate_type_id=c.id and cs.business_id=p.business_id
  join public.empty_bottle_stock bs on bs.bottle_type=p.bottle_type and bs.business_id=p.business_id
  where p.business_id=p_business and p.id=p_product and p.is_active and p.bottles_returnable
    and c.is_legacy=false and c.empty_family in ('NB','International Breweries','Guinness')
    and p.bottles_per_crate=c.pocket_count and c.pocket_count between 1 and 120;
  if not found then raise exception 'This crate and bottle combination is unavailable' using errcode='22023'; end if;
  return v_preview;
end
$review$;

create function public.save_owner_empty_set_assembly(
  p_business uuid,p_request uuid,p_product uuid,p_crate uuid,p_bottle text,p_expected_pockets integer,
  p_expected_crates integer,p_crate_revision bigint,p_expected_bottles integer,p_bare_seen integer,
  p_sets integer,p_date date
) returns jsonb language sql volatile security definer set search_path='' as $save$
  -- The writer rechecks actor, depot, gate, stock, fit and exact saved input.
  select private.assemble_confirmed_empty_sets(
    p_business,p_request,p_product,p_crate,p_bottle,p_expected_pockets,p_expected_crates,
    p_crate_revision,p_expected_bottles,p_bare_seen,p_sets,p_date
  );
$save$;

create function public.check_owner_empty_set_assembly(p_business uuid,p_request uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $check$
declare
  v_actor uuid:=auth.uid();
  v_receipt jsonb;
begin
  if p_request is null then raise exception 'Missing packing request' using errcode='22023'; end if;
  if not exists (
    select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business and m.user_id=v_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
  ) then raise exception 'Empty set assembly unavailable' using errcode='42501'; end if;

  -- Check can recover a saved receipt when only the feature is paused.
  -- Not seen is not proof that an in-flight request will never commit.
  select r.receipt into v_receipt from private.empty_set_assembly_receipts r
   where r.business_id=p_business and r.actor_id=v_actor and r.request_id=p_request;
  if not found then return jsonb_build_object('status','not_seen'); end if;
  return jsonb_build_object('status','saved','receipt',v_receipt);
end
$check$;

-- Advertise only unambiguous, exact stock combinations. The count is only a
-- threshold to show a review link, never permission to use any physical crate.
create function public.list_owner_empty_set_assembly_options(p_business uuid)
returns jsonb language sql stable security definer set search_path='' as $options$
  select coalesce(jsonb_agg(jsonb_build_object('productId', candidate.id,'bottleType',candidate.bottle_type)
    order by candidate.bottle_type,candidate.id),'[]'::jsonb)
  from (
    select p.id,p.bottle_type,count(*) over(partition by p.bottle_type) as match_count
    from private.business_memberships m
    join private.businesses d on d.id=m.business_id
    join private.empty_set_assembly_gates g on g.business_id=d.id and g.enabled
    join public.products p on p.business_id=d.id
    join public.crate_types c on c.id=p.crate_type_id and c.business_id=p.business_id
    join public.empty_crate_stock cs on cs.crate_type_id=c.id and cs.business_id=p.business_id
    join public.empty_bottle_stock bs on bs.bottle_type=p.bottle_type and bs.business_id=p.business_id
    where m.business_id=p_business and m.user_id=auth.uid() and m.member_kind='owner'
      and m.status='active' and d.status='active' and d.legacy_singleton is null
      and p.is_active and p.bottles_returnable and c.is_legacy=false
      and c.empty_family in ('NB','International Breweries','Guinness')
      and p.bottles_per_crate=c.pocket_count and c.pocket_count between 1 and 120
      and cs.quantity>0 and bs.quantity>=c.pocket_count
  ) candidate where candidate.match_count=1;
$options$;

revoke all on function public.review_owner_empty_set_assembly(uuid,uuid),
  public.save_owner_empty_set_assembly(uuid,uuid,uuid,uuid,text,integer,integer,bigint,integer,integer,integer,date),
  public.check_owner_empty_set_assembly(uuid,uuid), public.list_owner_empty_set_assembly_options(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.review_owner_empty_set_assembly(uuid,uuid),
  public.save_owner_empty_set_assembly(uuid,uuid,uuid,uuid,text,integer,integer,bigint,integer,integer,integer,date),
  public.check_owner_empty_set_assembly(uuid,uuid), public.list_owner_empty_set_assembly_options(uuid)
 to authenticated;
commit;
