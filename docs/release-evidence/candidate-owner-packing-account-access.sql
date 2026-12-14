-- Candidate only. Reading existing custody is distinct from issuing a crate.
-- Install after the packing ledger, scoped gate, and account summary; no flags or rows change.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.can_read_owner_packing_account(p_business uuid)
returns boolean language sql stable security definer set search_path='' as $access$
  select exists (
    select 1
    from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    where b.id=p_business and b.status='active' and b.legacy_singleton is null
      and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
      and (
        -- A paused gate is still a registered service. Even if a gate row
        -- goes missing later, recorded custody must remain visible.
        exists (select 1 from private.packing_checkout_gate g where g.business_id=b.id)
        or exists (select 1 from private.packing_crate_loans l where l.business_id=b.id)
      )
  );
$access$;
revoke all on function public.can_read_owner_packing_account(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_read_owner_packing_account(uuid) to authenticated;

-- One request and one snapshot: do not make an eligibility round trip before
-- fetching totals or let a lost registration look like a zero balance.
create function public.owner_read_registered_packing_account(
 p_business uuid,p_customer uuid,p_after_at timestamptz default null,
 p_after_sale uuid default null,p_after_type uuid default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $read$
begin
 if not public.can_read_owner_packing_account(p_business) then
   raise exception 'Packing account unavailable' using errcode='42501';
 end if;
 return public.owner_packing_account_summary(p_business,p_customer,p_after_at,p_after_sale,p_after_type);
end
$read$;
revoke all on function public.owner_read_registered_packing_account(uuid,uuid,timestamptz,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_read_registered_packing_account(uuid,uuid,timestamptz,uuid,uuid) to authenticated;

commit;
