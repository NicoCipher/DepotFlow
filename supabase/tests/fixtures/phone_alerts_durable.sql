-- Disposable test schema only. Loaded into a fresh fixture database by the
-- existing concurrency suite; do not put this in supabase/migrations.
begin;
create schema phone_fixture;
revoke all on schema phone_fixture from public;
create table phone_fixture.device (
  binding uuid primary key,
  owner_id uuid not null references auth.users(id),
  endpoint text not null unique check (endpoint = 'https://push.example.invalid/' || binding::text),
  mock_key text not null check (mock_key = 'fixture-key-only'),
  unique (binding, owner_id)
);
create table phone_fixture.consent (
  depot_id uuid not null,
  owner_id uuid not null,
  binding uuid not null,
  revision bigint not null check (revision > 0),
  authority text not null,
  enabled boolean not null,
  primary key (depot_id, owner_id, binding),
  foreign key (binding, owner_id) references phone_fixture.device(binding, owner_id),
  foreign key (depot_id, owner_id) references private.business_memberships(business_id, user_id)
);
create table phone_fixture.outbox (
  depot_id uuid not null,
  owner_id uuid not null,
  binding uuid not null,
  episode uuid not null,
  consent_revision bigint not null,
  attempt_consumed boolean not null default false,
  primary key (depot_id, owner_id, binding, episode),
  foreign key (depot_id, owner_id, binding)
    references phone_fixture.consent(depot_id, owner_id, binding)
);
-- xmin makes intervening fixture membership/depot updates visible across reads.
-- It is a fixture token, NOT a proposed production epoch or durable revision.
create function phone_fixture.lock_authority(p_depot uuid, p_owner uuid)
returns text language sql set search_path = pg_catalog, pg_temp as $$
  select m.xmin::text || ':' || b.xmin::text
  from private.business_memberships m
  join private.businesses b on b.id = m.business_id
  where m.business_id = p_depot and m.user_id = p_owner
    and m.member_kind = 'owner' and m.status = 'active'
    and b.status = 'active' and b.legacy_singleton is null
  for share of m, b
$$;
create function phone_fixture.set_consent(p_depot uuid, p_binding uuid, p_seen bigint, p_enabled boolean)
returns bigint language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_owner uuid := auth.uid();
  v_authority text;
  v_revision bigint;
begin
  v_authority := phone_fixture.lock_authority(p_depot, v_owner);
  if v_authority is null then
    raise exception 'Owner scope not available' using errcode = '42501';
  end if;
  if p_binding is null or p_seen is null or p_seen < 0 or p_enabled is null then
    raise exception 'Invalid consent' using errcode = '22023';
  end if;
  if p_enabled and p_seen = 0 then
    insert into phone_fixture.device values
      (p_binding, v_owner, 'https://push.example.invalid/' || p_binding::text, 'fixture-key-only')
    on conflict do nothing;
  end if;
  if not exists (select from phone_fixture.device where binding = p_binding and owner_id = v_owner) then
    raise exception 'Device scope not available' using errcode = '42501';
  end if;
  if p_seen = 0 and p_enabled then
    insert into phone_fixture.consent values (p_depot, v_owner, p_binding, 1, v_authority, true)
      on conflict do nothing
      returning revision into v_revision;
  else
    update phone_fixture.consent
    set revision = revision + 1, enabled = p_enabled, authority = v_authority
    where depot_id = p_depot and owner_id = v_owner and binding = p_binding and revision = p_seen
    returning revision into v_revision;
  end if;
  return v_revision;
end
$$;
create function phone_fixture.claim(p_depot uuid, p_owner uuid, p_binding uuid, p_episode uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_authority text;
  v_revision bigint;
begin
  v_authority := phone_fixture.lock_authority(p_depot, p_owner);
  if v_authority is null then return null; end if;
  -- Hold the exact consent row over the outbox write; consent updates use
  -- the same membership/depot → consent → outbox lock order.
  select revision into v_revision from phone_fixture.consent
  where depot_id = p_depot and owner_id = p_owner and binding = p_binding
    and enabled and authority = v_authority for update;
  if v_revision is null then return null; end if;
  update phone_fixture.outbox set attempt_consumed = true
  where depot_id = p_depot and owner_id = p_owner and binding = p_binding
    and episode = p_episode and consent_revision = v_revision and not attempt_consumed;
  if not found then return null; end if;
  return jsonb_build_object('title', 'DepotFlow',
    'body', 'Open DepotFlow to see what needs attention.', 'path', '/businesses');
end
$$;
revoke all on all tables in schema phone_fixture from public, anon, authenticated, service_role;
revoke all on all functions in schema phone_fixture from public, anon, authenticated, service_role;
grant usage on schema phone_fixture to authenticated, service_role;
grant execute on function phone_fixture.set_consent(uuid,uuid,bigint,boolean) to authenticated;
grant execute on function phone_fixture.claim(uuid,uuid,uuid,uuid) to service_role;
commit;
