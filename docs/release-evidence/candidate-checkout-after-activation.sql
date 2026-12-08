-- Candidate only. Installation does not open any new depot.
-- Roll out the existing checkout after durable owner-reviewed activation.
-- Keep the live pilot and its pause independent of the general rollout.
begin;
set local lock_timeout='5s';

create table private.depot_checkout_rollout (
 singleton boolean primary key default true check (singleton),
 enabled boolean not null default false
);
alter table private.depot_checkout_rollout enable row level security;
revoke all on private.depot_checkout_rollout from public,anon,authenticated,service_role;
insert into private.depot_checkout_rollout(singleton) values(true);

create function private.depot_has_reviewed_activation(p_business_id uuid)
returns boolean language sql stable set search_path='' as $eligible$
 select exists (
  select 1 from private.businesses b
  join private.business_opening_activations a on a.business_id=b.id
  where b.id=p_business_id and b.status='active' and b.legacy_singleton is not true
 );
$eligible$;
revoke all on function private.depot_has_reviewed_activation(uuid) from public,anon,authenticated,service_role;

create or replace function private.full_checkout_pilot_allowed(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $allowed$
 select exists(select 1 from private.business_sales_gate where singleton and not enabled)
   and exists(select 1 from private.business_customer_payment_gate where singleton and not enabled)
   and case
     when exists(select 1 from private.full_checkout_pilot where singleton and business_id=p_business_id)
     then exists(select 1 from private.full_checkout_pilot where singleton and business_id=p_business_id and enabled)
     else exists(select 1 from private.depot_checkout_rollout where singleton and enabled)
       and private.depot_has_reviewed_activation(p_business_id)
   end;
$allowed$;

create or replace function private.lock_full_checkout_pilot(p_business_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $lock$
declare v_pilot uuid; v_enabled boolean;
begin
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then return false; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then return false; end if;
 select business_id,enabled into v_pilot,v_enabled from private.full_checkout_pilot where singleton for share;
 if not found then return false; end if;
 if v_pilot is not null and v_pilot=p_business_id then return v_enabled; end if;
 perform 1 from private.depot_checkout_rollout where singleton and enabled for share;
 if not found then return false; end if;
 perform 1 from private.businesses b
  join private.business_opening_activations a on a.business_id=b.id
  where b.id=p_business_id and b.status='active' and b.legacy_singleton is not true
  for share of b,a;
 return found;
end;
$lock$;

create or replace function public.depot_original_checkout_access(p_business_id uuid)
returns text language sql stable security definer set search_path='' as $access$
 select case
   when not exists (
     select 1 from private.business_memberships m
     join private.businesses b on b.id=m.business_id
     where m.business_id=p_business_id and b.status='active' and b.legacy_singleton is not true
       and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
   ) then 'not_selected'
   when not exists(select 1 from private.full_checkout_pilot where singleton and business_id=p_business_id)
      and not private.depot_has_reviewed_activation(p_business_id) then 'not_selected'
   when private.full_checkout_pilot_allowed(p_business_id)
      and public.can_record_business_sale(p_business_id) then 'ready'
   else 'paused'
 end;
$access$;
revoke all on function public.depot_original_checkout_access(uuid) from public,anon,authenticated,service_role;
grant execute on function public.depot_original_checkout_access(uuid) to authenticated;
commit;
