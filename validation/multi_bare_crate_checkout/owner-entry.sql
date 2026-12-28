-- Disposable/pre-release entry points. Apply only after the atomic receipt
-- candidate and exact guard proof, never as part of the ordinary migration run.
begin;
set local lock_timeout='5s';

create function public.owner_bare_crate_checkout_available(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and p_business_id is not null
    and private.business_sale_write_allowed(p_business_id,auth.uid()) is true;
$$;

create function public.owner_save_checkout_split_with_bare_crates(
  p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
  p_paid numeric,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
  p_tenders jsonb,p_selection jsonb,p_owes_empties boolean
) returns jsonb language sql volatile security definer set search_path='' as $$
  select private.save_checkout_split_with_bare_crates(
    p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,
    p_lines,p_returned_crates,p_returned_bottles,p_tenders,p_selection,p_owes_empties);
$$;

create function public.owner_check_checkout_split_with_bare_crates(p_business_id uuid,p_request_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.check_checkout_split_with_bare_crates(p_business_id,p_request_id);
$$;

revoke all on function public.owner_bare_crate_checkout_available(uuid),
  public.owner_save_checkout_split_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean),
  public.owner_check_checkout_split_with_bare_crates(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_bare_crate_checkout_available(uuid),
  public.owner_save_checkout_split_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean),
  public.owner_check_checkout_split_with_bare_crates(uuid,uuid) to authenticated;
commit;
