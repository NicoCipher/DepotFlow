-- Candidate only. Not part of the deployment migrations.
-- Call inside a tenant sale transaction, after the approved physical return
-- has been resolved. This does not prove bottle fit or give settlement credit.
create function private.shared_return_bottle_identity(
  p_business_id uuid, p_version integer, p_catalogue_id uuid, p_crate_type_id uuid
)
returns table(stock_key text, display_name text, catalogue_id uuid)
language sql stable security invoker set search_path = ''
as $function$
  with current_release as (
    select r.version from private.crate_reference_releases r
    where r.published_at <= statement_timestamp()
    order by r.version desc limit 1
  ), verified as (
    select c.id, c.name, 'catalogue-bottle:' || c.id::text as canonical_key
    from current_release v
    join private.crate_reference_drinks d on d.version=v.version
    join public.product_catalogue c on c.id=d.catalogue_id
    join private.crate_reference_types t on (t.version,t.code)=(d.version,d.crate_code)
    join private.depot_crate_reference_links l on (l.version,l.crate_code)=(t.version,t.code)
    join public.crate_types ct on (ct.business_id,ct.id)=(l.business_id,l.crate_type_id)
    where (l.business_id,l.crate_type_id,v.version,c.id)=(p_business_id,p_crate_type_id,p_version,p_catalogue_id)
      and t.pockets > 0 and t.pockets=ct.pocket_count
      and nullif(btrim(d.bottle_group),'') is not null and nullif(btrim(c.name),'') is not null
  ), keys as (
    select v.*, k.keys, k.valid
    from verified v
    cross join lateral (
      select array_agg(distinct p.bottle_type) keys,
             coalesce(bool_and(l.catalogue_id is not null and nullif(btrim(p.bottle_type),'') is not null),true) valid
      from public.products p
      left join private.depot_drink_reference_links l on
        (l.business_id,l.product_id,l.version,l.catalogue_id)=(p.business_id,p.id,p_version,v.id)
      -- Retired product records can still have obligations or stock. Include them.
      where p.business_id=p_business_id and p.bottles_returnable and p.catalogue_product_id=v.id
    ) k
  ), resolved as (
    select k.*, coalesce(k.keys[1],k.canonical_key) as target_key
    from keys k
    where k.valid and coalesce(cardinality(k.keys),0)<=1
  )
  select x.target_key,x.name,x.id from resolved x
  where (x.target_key=x.canonical_key or x.target_key not like 'catalogue-bottle:%')
    -- Never combine a visible label shared with a different or unlinked drink.
    and not exists (
      select 1 from public.products p
      where p.business_id=p_business_id and p.bottle_type=x.target_key
        and (p.catalogue_product_id is distinct from x.id or not p.bottles_returnable)
    )
    -- If the canonical row already exists, refuse to split it
    -- or stranding later sales/returns behind the new product's legacy label.
    -- The eventual product-link path must reconcile that legacy key first.
    and (x.target_key=x.canonical_key or not exists (
      select 1 from public.empty_bottle_stock s
      where s.business_id=p_business_id and s.bottle_type=x.canonical_key
    ));
$function$;
revoke all on function private.shared_return_bottle_identity(uuid,integer,uuid,uuid)
from public, anon, authenticated, service_role;
