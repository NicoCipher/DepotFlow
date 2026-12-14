-- #113 candidate only. Read the exact recorded count; never write, infer
-- success from stock levels, or authorize replay when no result is visible.
begin;
create function public.check_business_empty_crate_count(
  p_business_id uuid, p_request_id uuid
) returns jsonb
language plpgsql stable security definer set search_path=''
as $read$
declare
  v_owner uuid := auth.uid();
  v_record private.business_empty_crate_counts%rowtype;
begin
  if v_owner is null or p_business_id is null or not exists (
    select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=v_owner
      and m.member_kind='owner' and m.status='active'
      and b.legacy_singleton is null and b.status in ('setup','active')
  ) then
    raise exception 'Business not available' using errcode='42501';
  end if;
  if p_request_id is null then
    raise exception 'A count reference is required' using errcode='22023';
  end if;
  -- Disabled count writes must not hide a verified original count. Look up
  -- the original actor and exact request, regardless of current stock.
  select e.* into v_record
    from private.business_empty_crate_counts e
    where e.business_id=p_business_id and e.request_id=p_request_id
      and e.actor_id=v_owner;
  if not found then
    -- A request may still be in flight. The UI must retain this reference.
    return jsonb_build_object('status','unresolved');
  end if;
  return jsonb_build_object('status','recorded',
    'requestId',v_record.request_id,'businessId',v_record.business_id,
    'crateTypeId',v_record.crate_type_id,'previous',v_record.previous_quantity,
    'quantity',v_record.new_quantity,'businessDate',v_record.business_date);
end;
$read$;
revoke all on function public.check_business_empty_crate_count(uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.check_business_empty_crate_count(uuid,uuid) to authenticated;
commit;
