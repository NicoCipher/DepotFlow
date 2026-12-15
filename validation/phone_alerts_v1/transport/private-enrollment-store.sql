-- Staged evidence only. Never apply this through app migrations.
-- No login/role grants are installed by this file. A future separately
-- attested workload needs an exact restricted database login, not a public
-- RPC or service-role passthrough.
begin;
create schema phone_enrollment_stage;
revoke all on schema phone_enrollment_stage from public,anon,authenticated,service_role;

create table phone_enrollment_stage.preview_pin (
  id uuid primary key,
  deployment text not null unique check (deployment ~ '^[a-zA-Z0-9_-]{12,100}$'),
  execution_login name not null,
  origin text not null,
  application_server_key text not null check (application_server_key ~ '^B[A-Za-z0-9_-]{86}$'),
  revision integer not null check (revision > 0),
  enabled boolean not null default false,
  expires_at timestamptz not null check (isfinite(expires_at))
);

create table phone_enrollment_stage.device_consent (
  pin_id uuid primary key references phone_enrollment_stage.preview_pin(id),
  owner_id uuid not null references auth.users(id),
  depot_id uuid not null references private.businesses(id),
  device_id uuid not null unique,
  proof_hash text unique check (proof_hash ~ '^[0-9a-f]{64}$'),
  ticket_hash text unique check (ticket_hash ~ '^[0-9a-f]{64}$'),
  ticket_expires_at timestamptz check (isfinite(ticket_expires_at)),
  check ((ticket_hash is null)=(ticket_expires_at is null)),
  check ((proof_hash is null)<>(ticket_hash is null)),
  check (not enabled or proof_hash is not null),
  revision integer not null default 1 check (revision > 0),
  enabled boolean not null default false,
  endpoint_hash text unique check (endpoint_hash ~ '^[0-9a-f]{64}$'),
  sealed_subscription text check (pg_catalog.octet_length(sealed_subscription) between 44 and 4096
    and sealed_subscription ~ '^[A-Za-z0-9_-]+$'),
  check (enabled=(sealed_subscription is not null)),
  check (not enabled or endpoint_hash is not null)
);
alter table phone_enrollment_stage.preview_pin enable row level security;
alter table phone_enrollment_stage.device_consent enable row level security;
revoke all on all tables in schema phone_enrollment_stage from public,anon,authenticated,service_role;

create function phone_enrollment_stage.resolve(
  p_deployment text, p_owner uuid, p_depot uuid, p_proof_hash text
) returns jsonb
language sql volatile security definer set search_path=''
as $scope$
  select pg_catalog.jsonb_build_object(
    'kind','private-phone-preview-v1','ownerId',c.owner_id,'depotId',c.depot_id,'deviceId',c.device_id,
    'origin',p.origin,'revision',c.revision,'pinRevision',p.revision,
    'expiresAt',pg_catalog.floor(extract(epoch from p.expires_at)*1000),
    'applicationServerKey',p.application_server_key,'state',case when c.enabled then 'on' else 'off' end)
  from phone_enrollment_stage.preview_pin p
  join phone_enrollment_stage.device_consent c on c.pin_id=p.id
  join private.businesses b on b.id=c.depot_id and b.status='active' and b.legacy_singleton is null
  join private.business_memberships m on m.business_id=b.id and m.user_id=c.owner_id
    and m.status='active' and m.member_kind='owner'
  where p.execution_login=session_user and p.deployment=p_deployment
    and p.enabled and p.expires_at>pg_catalog.clock_timestamp()
    and c.owner_id=p_owner and (p_depot is null or c.depot_id=p_depot)
    and c.proof_hash=p_proof_hash
$scope$;

create function phone_enrollment_stage.change(
  p_deployment text, p_owner uuid, p_depot uuid, p_device uuid, p_proof_hash text,
  p_pin_revision integer, p_consent_revision integer, p_enable boolean,
  p_endpoint_hash text, p_sealed_subscription text
) returns text
language plpgsql volatile security definer set search_path=''
as $write$
declare v_pin phone_enrollment_stage.preview_pin%rowtype;
  v_binding phone_enrollment_stage.device_consent%rowtype;
begin
  if p_enable is null or p_pin_revision is null or p_consent_revision is null then return null; end if;
  if p_enable then
    if p_endpoint_hash is null or p_endpoint_hash !~ '^[0-9a-f]{64}$'
       or p_sealed_subscription is null or pg_catalog.octet_length(p_sealed_subscription) not between 44 and 4096
       or p_sealed_subscription !~ '^[A-Za-z0-9_-]+$'
    then return null; end if;
  elsif p_endpoint_hash is not null or p_sealed_subscription is not null then return null;
  end if;

  -- Real login identity, independent pin, ownership, then exact consent CAS.
  -- A platform JWT is not magically verified by this SQL; the future
  -- approved workload-to-login adapter is a separate prerequisite.
  select p.* into v_pin from phone_enrollment_stage.preview_pin p
  where p.execution_login=session_user and p.deployment=p_deployment and p.enabled
    and p.revision=p_pin_revision and p.expires_at>pg_catalog.clock_timestamp()
  for share of p;
  if not found then return null; end if;
  perform 1 from private.business_memberships m
  join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.status='active' and b.legacy_singleton is null
    and m.user_id=p_owner and m.member_kind='owner' and m.status='active'
  for share of m,b;
  if not found then return null; end if;
  select c.* into v_binding from phone_enrollment_stage.device_consent c
  where c.pin_id=v_pin.id and c.owner_id=p_owner and c.depot_id=p_depot
    and c.device_id=p_device and c.proof_hash=p_proof_hash
    and c.revision=p_consent_revision
  for update of c;
  if not found or v_pin.expires_at<=pg_catalog.clock_timestamp() then return null; end if;
  if p_enable and (v_binding.enabled or
      (v_binding.endpoint_hash is not null and v_binding.endpoint_hash<>p_endpoint_hash))
  then return null; end if;

  -- Off clears encrypted subscription bytes; preserve only the private
  -- endpoint fingerprint and revision to prevent accidental adoption.
  update phone_enrollment_stage.device_consent
    set enabled=p_enable, revision=revision+1,
      endpoint_hash=case when p_enable then p_endpoint_hash else endpoint_hash end,
      sealed_subscription=case when p_enable then p_sealed_subscription else null end
    where pin_id=v_pin.id and revision=p_consent_revision;
  if not found then return null; end if;
  return case when p_enable then 'on' else 'off' end;
exception when unique_violation then
  -- Do not disclose whether another scope already holds this endpoint.
  return null;
end;
$write$;


-- Each ticket maps to exactly one device UUID preseeded by the operator.
create function phone_enrollment_stage.binding_scope(p_deployment text,p_owner uuid,p_depot uuid) returns jsonb
language sql volatile security definer set search_path=''
as $binding_scope$
  select pg_catalog.jsonb_build_object(
    'ownerId',c.owner_id,'depotId',c.depot_id,'origin',p.origin,'pinRevision',p.revision,
    'expiresAt',pg_catalog.floor(extract(epoch from least(p.expires_at,c.ticket_expires_at))*1000))
  from phone_enrollment_stage.preview_pin p
  join phone_enrollment_stage.device_consent c on c.pin_id=p.id
  join private.businesses b on b.id=c.depot_id and b.status='active' and b.legacy_singleton is null
  join private.business_memberships m on m.business_id=b.id and m.user_id=c.owner_id
    and m.status='active' and m.member_kind='owner'
  where p.execution_login=session_user and p.deployment=p_deployment and p.enabled
    and p.expires_at>pg_catalog.clock_timestamp() and c.ticket_expires_at>pg_catalog.clock_timestamp()
    and c.owner_id=p_owner and c.depot_id=p_depot and c.proof_hash is null
$binding_scope$;

create function phone_enrollment_stage.bind_device(
  p_deployment text,p_owner uuid,p_depot uuid,p_pin_revision integer,p_ticket_hash text,p_proof_hash text
) returns boolean
language plpgsql volatile security definer set search_path=''
as $bind_device$
declare v_pin phone_enrollment_stage.preview_pin%rowtype;
begin
  if p_ticket_hash is null or p_ticket_hash !~ '^[0-9a-f]{64}$'
    or p_proof_hash is null or p_proof_hash !~ '^[0-9a-f]{64}$'
    or p_ticket_hash=p_proof_hash then return false; end if;
  select p.* into v_pin from phone_enrollment_stage.preview_pin p
  where p.execution_login=session_user and p.deployment=p_deployment and p.enabled
    and p.revision=p_pin_revision and p.expires_at>pg_catalog.clock_timestamp()
  for share of p;
  if not found then return false; end if;
  perform 1 from private.business_memberships m
  join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.status='active' and b.legacy_singleton is null
    and m.user_id=p_owner and m.member_kind='owner' and m.status='active'
  for share of m,b;
  if not found then return false; end if;
  perform 1 from phone_enrollment_stage.device_consent c
  where c.pin_id=v_pin.id and c.owner_id=p_owner and c.depot_id=p_depot
    and c.proof_hash is null and c.ticket_hash=p_ticket_hash
  for update of c;
  if not found or v_pin.expires_at<=pg_catalog.clock_timestamp() then return false; end if;
  update phone_enrollment_stage.device_consent
  set proof_hash=p_proof_hash,ticket_hash=null,ticket_expires_at=null
  where pin_id=v_pin.id and proof_hash is null and ticket_hash=p_ticket_hash
    and ticket_expires_at>pg_catalog.clock_timestamp();
  return found;
exception when unique_violation then return false;
end;
$bind_device$;

revoke all on function phone_enrollment_stage.binding_scope(text,uuid,uuid),
  phone_enrollment_stage.bind_device(text,uuid,uuid,integer,text,text),
  phone_enrollment_stage.resolve(text,uuid,uuid,text),
  phone_enrollment_stage.change(text,uuid,uuid,uuid,text,integer,integer,boolean,text,text)
  from public,anon,authenticated,service_role;
commit;
