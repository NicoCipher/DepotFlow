begin;
create function public.read_depot_original_checkout_preflight(p_business_id uuid,p_session_owner_id uuid)
returns text language plpgsql volatile security invoker set search_path='' as $preflight$
declare gate text;
begin
  if auth.uid() is null or auth.uid() is distinct from p_session_owner_id or p_business_id is null then
    return 'unavailable';
  end if;
  gate:=public.depot_original_checkout_access(p_business_id);
  if gate in ('paused','not_selected') then return gate; end if;
  if gate is distinct from 'ready' then return 'unavailable'; end if;
  begin
    if (public.check_business_deposit_sale_request(p_business_id,pg_catalog.gen_random_uuid(),false)->>'status')='unknown'
      then return 'ready'; end if;
  exception when insufficient_privilege or undefined_function then
    return 'paused';
  end;
  return 'paused';
end $preflight$;
revoke all on function public.read_depot_original_checkout_preflight(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_original_checkout_preflight(uuid,uuid) to authenticated;
commit;
