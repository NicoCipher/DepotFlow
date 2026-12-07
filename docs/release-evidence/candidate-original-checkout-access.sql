-- Release candidate only. The route may open only for the selected active depot.
-- This function exposes a status to its owner, never enables sales or grants writes.
begin;
create function public.depot_original_checkout_access(p_business_id uuid)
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
   ) then 'not_selected'
   when private.full_checkout_pilot_allowed(p_business_id)
      and public.can_record_business_sale(p_business_id) then 'ready'
   else 'paused'
 end;
$access$;
revoke all on function public.depot_original_checkout_access(uuid) from public,anon,authenticated,service_role;
grant execute on function public.depot_original_checkout_access(uuid) to authenticated;
commit;
