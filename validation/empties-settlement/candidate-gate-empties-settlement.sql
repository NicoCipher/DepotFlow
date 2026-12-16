-- Rollback-only compatibility proof. Install after both tentative writers.
begin;
create table private.empties_settlement_checkout_pilot (
 business_id uuid primary key references private.businesses(id),
 enabled boolean not null default false
);
alter table private.empties_settlement_checkout_pilot enable row level security;
revoke all on private.empties_settlement_checkout_pilot from public,anon,authenticated,service_role;

create function private.lock_empties_settlement_checkout_pilot(p_business_id uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $lease$
begin
 perform 1 from private.empties_settlement_checkout_pilot
  where enabled and business_id=p_business_id and exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null)
  for share;
 return found;
end $lease$;
revoke all on function private.lock_empties_settlement_checkout_pilot(uuid)
 from public,anon,authenticated,service_role;

do $guard$
declare
 target regprocedure; source text;
 hook constant text := E'\nbegin\n';
 fence constant text := E'\nbegin\n if not private.lock_empties_settlement_checkout_pilot(p_business_id) then\n   raise exception using errcode=''42501'',message=''This one-off empties choice is unavailable for this depot.'';\n end if;\n';
begin
 foreach target in array array[
  'public.save_business_sale_with_optional_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)'::regprocedure,
  'public.save_business_sale_with_empties_owed(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure
 ] loop
  source:=pg_catalog.pg_get_functiondef(target);
  if pg_catalog.cardinality(pg_catalog.string_to_array(source,hook))<>2 then
   raise exception 'Unexpected one-off sale writer; review before applying';
  end if;
  execute pg_catalog.replace(source,hook,fence);
 end loop;
end $guard$;

grant execute on function public.save_business_sale_with_empties_owed(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)
 to authenticated;
-- Readiness is visible only to the owner of this exact active depot.
-- This is only a UI hint: the writers independently lock and check the pilot.
create function public.owner_empties_settlement_available(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $ready$
 select auth.uid() is not null
  and exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=auth.uid()
      and m.member_kind='owner' and m.status='active'
      and b.status='active' and b.legacy_singleton is null)
  and private.full_checkout_pilot_allowed(p_business_id)
  and exists(select 1 from private.empties_settlement_checkout_pilot p
    where p.enabled and p.business_id=p_business_id);
$ready$;
revoke all on function public.owner_empties_settlement_available(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_empties_settlement_available(uuid) to authenticated;
rollback;
