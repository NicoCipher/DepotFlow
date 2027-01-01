-- Disposable evidence only. Operational count write grants are unchanged.
begin;
set local statement_timeout='5s';
set local lock_timeout='1s';

create function public.owner_read_empty_crate_count_receipt(
  p_business_id uuid,p_request_id uuid
) returns jsonb
language plpgsql stable security definer set search_path=''
as $receipt$
declare
  actor uuid:=auth.uid();
  receipt private.business_empty_crate_counts%rowtype;
begin
  if actor is null or p_business_id is null or p_request_id is null or not exists(
    select 1 from private.business_memberships m
      join private.businesses b on b.id=m.business_id
    where m.user_id=actor and m.business_id=p_business_id
      and m.member_kind='owner' and m.status='active'
      and b.status='active' and b.legacy_singleton is null
  ) then
    raise exception 'Business not available' using errcode='42501';
  end if;

  -- Read the immutable, signed count, not its current stock. Read recovery
  -- remains usable if new counter writes are paused. No row leak to a
  -- second owner and no automatic save if the original request is in flight.
  select * into receipt from private.business_empty_crate_counts r
    where r.business_id=p_business_id and r.request_id=p_request_id and r.actor_id=actor;
  if not found then
    if exists(select 1 from private.business_empty_crate_count_fences f
      where f.business_id=p_business_id and f.request_id=p_request_id and f.actor_id=actor)
    then return jsonb_build_object('status','closed','businessId',p_business_id,'requestId',p_request_id); end if;
    return jsonb_build_object('status','unknown');
  end if;
  return jsonb_build_object('status','saved','requestId',receipt.request_id,
    'crateTypeId',receipt.crate_type_id,'businessDate',receipt.business_date,
    'previous',receipt.previous_quantity,'quantity',receipt.new_quantity);
end
$receipt$;
revoke all on function public.owner_read_empty_crate_count_receipt(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.owner_read_empty_crate_count_receipt(uuid,uuid) to authenticated;
rollback;
