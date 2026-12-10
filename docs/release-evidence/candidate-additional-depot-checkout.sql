-- Staged only. Installs an empty enrollment list; does not enroll a depot,
-- alter Walnik's selector, or change opening stock, sales or customer records.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $preflight$
begin
 if strpos(pg_get_functiondef('private.lock_full_checkout_pilot(uuid)'::regprocedure),
      'where singleton and enabled and business_id=p_business_id for share')=0
    or strpos(pg_get_functiondef('private.full_checkout_pilot_allowed(uuid)'::regprocedure),
      'where singleton and enabled and business_id=p_business_id')=0
    or strpos(pg_get_functiondef('public.depot_original_checkout_access(uuid)'::regprocedure),
      'private.full_checkout_pilot_allowed(p_business_id)')=0 then
   raise exception 'Expected the existing scoped checkout and owner-only access definitions';
 end if;
end $preflight$;

-- The FK requires a canonical, recorded opening activation. Membership and
-- request locks remain the responsibility of the existing scoped writers.
create table private.additional_depot_checkout (
 business_id uuid primary key references private.business_opening_activations(business_id) on delete restrict,
 enabled boolean not null default false,
 reviewed_at timestamptz not null default pg_catalog.clock_timestamp()
);
alter table private.additional_depot_checkout enable row level security;
revoke all on private.additional_depot_checkout from public,anon,authenticated,service_role;

create or replace function private.full_checkout_pilot_allowed(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $allowed$
 select exists(select 1 from private.business_sales_gate where singleton and not enabled)
    and exists(select 1 from private.business_customer_payment_gate where singleton and not enabled)
    and coalesce(
     (select enabled from private.full_checkout_pilot where singleton and business_id=p_business_id),
     (select enabled from private.additional_depot_checkout where business_id=p_business_id),
     false);
$allowed$;

create or replace function private.lock_full_checkout_pilot(p_business_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $lock$
declare v_pilot uuid; v_enabled boolean;
begin
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then return false; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then return false; end if;
 -- Keep the original pause authoritative, including over accidental enrollment.
 select business_id,enabled into v_pilot,v_enabled from private.full_checkout_pilot where singleton for share;
 if not found then return false; end if;
 if v_pilot=p_business_id then return v_enabled; end if;
 perform 1 from private.additional_depot_checkout where business_id=p_business_id and enabled for share;
 return found;
end $lock$;

create or replace function public.depot_original_checkout_access(p_business_id uuid)
returns text language sql stable security definer set search_path='' as $access$
 select case
   when not exists (
     select 1 from private.business_memberships m
     join private.businesses b on b.id=m.business_id
     where m.business_id=p_business_id and b.status='active' and b.legacy_singleton is not true
       and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
   ) then 'not_selected'
   when not exists (
     select 1 from private.full_checkout_pilot p where p.singleton and p.business_id=p_business_id
   ) and not exists (
     select 1 from private.additional_depot_checkout p where p.business_id=p_business_id
   ) then 'not_selected'
   when private.full_checkout_pilot_allowed(p_business_id)
      and public.can_record_business_sale(p_business_id) then 'ready'
   else 'paused'
 end;
$access$;

revoke all on function private.full_checkout_pilot_allowed(uuid),private.lock_full_checkout_pilot(uuid)
 from public,anon,authenticated,service_role;
revoke all on function public.depot_original_checkout_access(uuid) from public,anon,authenticated,service_role;
grant execute on function public.depot_original_checkout_access(uuid) to authenticated;
commit;
