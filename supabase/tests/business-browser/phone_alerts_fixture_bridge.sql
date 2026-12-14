-- Only the existing signed localhost browser harness installs these wrappers.
begin;
create function public.phone_fixture_get_consent(p_business_id uuid, p_binding uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_owner uuid := auth.uid();
  v_authority text;
  v_consent phone_fixture.consent;
begin
  v_authority := phone_fixture.lock_authority(p_business_id, v_owner);
  if v_authority is null then
    raise exception 'Fixture owner scope not available' using errcode = '42501';
  end if;
  select * into v_consent from phone_fixture.consent
    where depot_id = p_business_id and owner_id = v_owner and binding = p_binding;
  return jsonb_build_object('revision', coalesce(v_consent.revision, 0),
    'enabled', coalesce(v_consent.enabled and v_consent.authority = v_authority, false));
end
$$;
create function public.phone_fixture_set_consent(p_business_id uuid, p_binding uuid, p_revision bigint, p_enable boolean)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  v_revision bigint;
begin
  v_revision := phone_fixture.set_consent(p_business_id, p_binding, p_revision, p_enable);
  if v_revision is null then return null; end if;
  return jsonb_build_object('revision', v_revision, 'enabled', p_enable);
end
$$;
revoke all on function public.phone_fixture_get_consent(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function public.phone_fixture_set_consent(uuid,uuid,bigint,boolean) from public, anon, authenticated, service_role;
grant execute on function public.phone_fixture_get_consent(uuid,uuid) to authenticated;
grant execute on function public.phone_fixture_set_consent(uuid,uuid,bigint,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
