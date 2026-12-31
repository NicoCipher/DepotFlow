-- Disposable interface candidate. Nothing granted or enabled yet.
create function public.record_customer_carrier_deposit_return(
 p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_component_key text,p_request_id uuid,p_parts jsonb
) returns jsonb language sql volatile security definer set search_path='' as $visit$
 select private.record_customer_carrier_deposit_return(p_business_id,p_customer_id,p_sale_id,p_component_key,p_request_id,p_parts)
$visit$;
create function public.owner_combined_carry_deposit_checkout_available(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $capability$
 select public.owner_ordinary_bare_crate_checkout_available(p_business_id)
    and public.owner_deposit_agreement_available(p_business_id)
$capability$;
revoke all on function public.record_customer_carrier_deposit_return(uuid,uuid,uuid,text,uuid,jsonb),
 public.owner_combined_carry_deposit_checkout_available(uuid)
 from public,anon,authenticated,service_role;
-- The two public existing reader interfaces can be replaced atomically with
-- wrappers around the staged union only once the app parser is deployed.
-- Existing public ACL retained at that future release, no new owner setting.
