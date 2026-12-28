-- Checkout reads a depot's own rate revision, not the legacy shop's prices.
begin;
create function public.owner_checkout_deposit_rates(p_business_id uuid)
returns jsonb language sql stable security definer set search_path='' as $rates$
 with saved as materialized (select private.owner_depot_deposit_terms(p_business_id) as rates),
 crate_rates as (
  select x,exists(select from public.crate_types t where t.business_id=p_business_id
    and t.id=(x->>'crateTypeId')::uuid and not t.is_legacy and t.pocket_count between 1 and 120
    and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=x->>'physicalIdentity') as is_current
  from saved cross join lateral jsonb_array_elements(saved.rates->'crates') x
 )
 select jsonb_build_object(
   'revision',saved.rates->'revision','bottleAmount',saved.rates->'bottleAmount',
   'crates',coalesce((select jsonb_agg(x-'physicalIdentity' order by x->>'crateTypeId') from crate_rates where is_current),'[]'::jsonb),
   'staleCrateIds',coalesce((select jsonb_agg(x->>'crateTypeId' order by x->>'crateTypeId') from crate_rates where not is_current),'[]'::jsonb),
   'packagingChanged',exists(select from crate_rates where not is_current)
 ) from saved;
$rates$;
revoke all on function public.owner_checkout_deposit_rates(uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_deposit_rates(uuid) to authenticated;
commit;
