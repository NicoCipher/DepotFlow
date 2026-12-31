-- #130 staged candidate only (NOT in supabase/migrations/).
-- Exposes a paused-by-default capability probe and authenticated wrapper
-- around PR #404's private.save_checkout_with_extra_empties.
--
-- Prerequisites (must already be installed before this file):
--   1. validation/empties-settlement/candidate-protect-deposit-backed-empties.sql
--      (defines private.deposit_reserved_empty_units)
--   2. docs/release-evidence/candidate-checkout-older-empty-balances.sql
--   3. docs/release-evidence/candidate-lock-checkout-older-empty-credits.sql
--   4. docs/release-evidence/candidate-checkout-extra-empty-receipt-lines.sql
--   5. docs/release-evidence/candidate-checkout-older-empty-credit-intents.sql
--   6. docs/release-evidence/candidate-apply-checkout-older-empty-credits.sql
--   7. docs/release-evidence/candidate-attach-checkout-older-empty-credit-receipt.sql
--   8. docs/release-evidence/candidate-checkout-extra-empty-request-inputs.sql
--   9. docs/release-evidence/candidate-attach-checkout-held-empty-receipt.sql
begin;
set local lock_timeout = '200ms';
set local statement_timeout = '5s';

create function public.can_use_checkout_extra_empties(p_business_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $cap$
  select auth.uid() is not null
    and p_business_id is not null
    and exists (
      select 1
      from private.checkout_extra_empty_pilot g
      join private.businesses b on b.id = g.business_id
      join private.business_memberships m on m.business_id = b.id
      where g.singleton
        and g.enabled
        and g.business_id = p_business_id
        and b.status = 'active'
        and b.legacy_singleton is null
        and m.user_id = auth.uid()
        and m.member_kind = 'owner'
        and m.status = 'active'
    )
    and exists (select 1 from private.legacy_write_scope_gate where enabled)
    and private.full_checkout_pilot_allowed(p_business_id);
$cap$;
revoke all on function public.can_use_checkout_extra_empties(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.can_use_checkout_extra_empties(uuid) to authenticated;

create function public.save_business_sale_with_extra_empties(
  p_business_id uuid,
  p_customer_id uuid,
  p_request_id uuid,
  p_business_date date,
  p_paid numeric,
  p_payment_method text,
  p_lines jsonb,
  p_reviewed jsonb,
  p_tenders jsonb default null,
  p_opening integer default null,
  p_old_amount integer default null,
  p_old_method text default null,
  p_revision bigint default null,
  p_deposit_amount integer default null,
  p_deposit_method text default null
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $pub_save$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  return private.save_checkout_with_extra_empties(
    p_business_id,
    p_customer_id,
    p_request_id,
    p_business_date,
    p_paid,
    p_payment_method,
    p_lines,
    p_reviewed,
    p_tenders,
    p_opening,
    p_old_amount,
    p_old_method,
    p_revision,
    p_deposit_amount,
    p_deposit_method
  );
end;
$pub_save$;
revoke all on function public.save_business_sale_with_extra_empties(
  uuid, uuid, uuid, date, numeric, text, jsonb, jsonb, jsonb, integer, integer, text, bigint, integer, text
) from public, anon, authenticated, service_role;
grant execute on function public.save_business_sale_with_extra_empties(
  uuid, uuid, uuid, date, numeric, text, jsonb, jsonb, jsonb, integer, integer, text, bigint, integer, text
) to authenticated;
commit;
