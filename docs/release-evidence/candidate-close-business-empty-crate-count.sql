-- Draft #113: make closing an uncertain count an explicit owner action.
-- Candidate only. Install together with the staged read-only count lookup.
begin;

create table private.business_empty_crate_count_fences (
  business_id uuid not null references private.businesses(id),
  request_id uuid not null,
  actor_id uuid not null,
  closed_at timestamptz not null default pg_catalog.now(),
  primary key(business_id,request_id)
);
revoke all on private.business_empty_crate_count_fences from public,anon,authenticated,service_role;

create function public.close_business_empty_crate_count(p_business_id uuid,p_request_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path=''
as $close$
declare
  v_actor uuid := auth.uid();
  v_count private.business_empty_crate_counts%rowtype;
  v_fence_actor uuid;
begin
  if v_actor is null or p_business_id is null or p_request_id is null then
    raise exception 'Empty-crate count status is unavailable' using errcode='42501';
  end if;
  perform 1 from private.business_memberships m
  join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=v_actor
    and m.member_kind='owner' and m.status='active'
    and b.status='active' and b.legacy_singleton is null
  for share of m,b;
  if not found then
    raise exception 'Empty-crate count status is unavailable' using errcode='42501';
  end if;

  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Retry empty-crate count status in a read committed transaction' using errcode='0A000';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
  select * into v_count from private.business_empty_crate_counts
  where business_id=p_business_id and request_id=p_request_id;
  if found then
    if v_count.actor_id<>v_actor then
      raise exception 'Empty-crate count status is unavailable' using errcode='42501';
    end if;
    return pg_catalog.jsonb_build_object('status','recorded',
      'requestId',v_count.request_id,'businessId',v_count.business_id,
      'crateTypeId',v_count.crate_type_id,'previous',v_count.previous_quantity,
      'quantity',v_count.new_quantity,'businessDate',v_count.business_date);
  end if;

  insert into private.business_empty_crate_count_fences(business_id,request_id,actor_id)
  values (p_business_id,p_request_id,v_actor)
  on conflict (business_id,request_id) do nothing;
  select actor_id into strict v_fence_actor from private.business_empty_crate_count_fences
  where business_id=p_business_id and request_id=p_request_id;
  if v_fence_actor<>v_actor then
    raise exception 'Empty-crate count status is unavailable' using errcode='42501';
  end if;
  return pg_catalog.jsonb_build_object('status','closed','businessId',p_business_id,'requestId',p_request_id);
end;
$close$;
revoke all on function public.close_business_empty_crate_count(uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.close_business_empty_crate_count(uuid,uuid) to authenticated;

create function private.reject_closed_business_empty_crate_count()
returns trigger
language plpgsql volatile security definer set search_path=''
as $reject$
begin
  -- This is the same (business, request) lock already acquired by the
  -- existing writer. A rejected receipt INSERT rolls back its preceding
  -- stock UPDATE in the same transaction.
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Retry empty-crate count in a read committed transaction' using errcode='0A000';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.business_id::text||':'||new.request_id::text,0));
  if exists (select 1 from private.business_empty_crate_count_fences f
    where f.business_id=new.business_id and f.request_id=new.request_id) then
    raise exception 'This empty-crate count was closed and cannot be saved' using errcode='23514';
  end if;
  return new;
end;
$reject$;
revoke all on function private.reject_closed_business_empty_crate_count()
from public,anon,authenticated,service_role;
create trigger reject_closed_business_empty_crate_count
  before insert on private.business_empty_crate_counts for each row
  execute function private.reject_closed_business_empty_crate_count();

commit;
