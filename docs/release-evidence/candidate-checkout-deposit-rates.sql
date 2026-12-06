-- Checkout reads a depot's own rate revision, not the legacy shop's prices.
begin;
create function public.owner_checkout_deposit_rates(p_business_id uuid)
returns jsonb language sql stable security definer set search_path='' as $rates$
 select private.owner_depot_deposit_terms(p_business_id);
$rates$;
revoke all on function public.owner_checkout_deposit_rates(uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_deposit_rates(uuid) to authenticated;
commit;
