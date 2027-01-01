-- #130 candidate. Private pre-save lock and validation; no ledger writes.
begin;
create function private.lock_checkout_older_empty_credits(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_credits jsonb
) returns jsonb
language plpgsql volatile security definer set search_path=''
as $lock$
declare
  v_actor uuid := auth.uid();
  v_item jsonb;
  v_kind text;
  v_type text;
  v_before integer;
  v_count integer;
  v_reserved bigint;
  v_plan jsonb := '[]'::jsonb;
begin
  if v_actor is null or p_request_id is null or not exists (
    select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where b.id=p_business_id and m.user_id=v_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
  ) then raise exception 'Checkout empty balances are unavailable' using errcode='42501'; end if;
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed'
  then raise exception 'Review the sale in a read committed transaction' using errcode='0A000'; end if;

  if jsonb_typeof(p_credits) is distinct from 'array' then
    raise exception 'Choose exact returns for previous balances' using errcode='22023';
  end if;
  if jsonb_array_length(p_credits)>100 or octet_length(p_credits::text)>32768 then
    raise exception 'Review fewer empty returns at once' using errcode='22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_credits) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Check the reviewed return details' using errcode='22023';
    end if;
    if (v_item - array['kind','type','quantity','expectedOutstanding']) <> '{}'::jsonb
      or coalesce(v_item->>'kind','') not in ('crate','bottle')
      or jsonb_typeof(v_item->'type') is distinct from 'string'
      or coalesce(v_item->>'type','')='' or length(v_item->>'type')>128
      or jsonb_typeof(v_item->'quantity') is distinct from 'number'
      or coalesce(v_item->>'quantity','') !~ '^[1-9][0-9]{0,9}$'
      or jsonb_typeof(v_item->'expectedOutstanding') is distinct from 'number'
      or coalesce(v_item->>'expectedOutstanding','') !~ '^[1-9][0-9]{0,9}$'
    then raise exception 'Check the reviewed return details' using errcode='22023'; end if;
    if (v_item->>'quantity')::bigint > (v_item->>'expectedOutstanding')::bigint
      or (v_item->>'expectedOutstanding')::bigint > 2147483647
    then raise exception 'Credit cannot exceed the reviewed balance' using errcode='22023'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_credits) x
    group by x->>'kind',x->>'type' having count(*)>1) then
    raise exception 'Combine credits for the same empty type' using errcode='22023';
  end if;

  -- Same request fence as checkout; the outer writer must recover an existing
  -- receipt before touching any old balance. Preserve checkout's lock order.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
  if exists(select 1 from public.sales where business_id=p_business_id and request_id=p_request_id)
  then raise exception 'Recover this sale before reviewing any new credits' using errcode='40001'; end if;
  perform 1 from public.customers where business_id=p_business_id and id=p_customer_id
    and archived_at is null for update;
  if not found then raise exception 'Checkout empty balances are unavailable' using errcode='42501'; end if;

  -- Align with existing bottle-then-crate settlement lock ordering. Never
  -- derive an older balance from rows written by this same sale.
  for v_item in select value from jsonb_array_elements(p_credits)
    order by value->>'kind',value->>'type' loop
    v_kind := v_item->>'kind';
    v_type := v_item->>'type';
    v_count := (v_item->>'quantity')::int;
    if v_kind='bottle' then
      select o.quantity into v_before from public.bottle_obligations o
      where o.business_id=p_business_id and o.customer_id=p_customer_id and o.bottle_type=v_type
        and exists(select 1 from public.products p where p.business_id=o.business_id
          and p.bottles_returnable and p.bottle_type=o.bottle_type)
      for update of o;
    else
      if v_type !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then raise exception 'Choose the exact crate type' using errcode='22023'; end if;
      select o.quantity into v_before from public.crate_obligations o
      join public.crate_types t on t.id=o.crate_type_id and t.business_id=o.business_id and not t.is_legacy
      where o.business_id=p_business_id and o.customer_id=p_customer_id and o.crate_type_id=v_type::uuid
      for update of o;
    end if;
    if v_before is distinct from (v_item->>'expectedOutstanding')::int
    then raise exception 'Previous empties owed changed; review the sale again' using errcode='40001'; end if;
    -- A deposit is resolved only through its original receipt. Recheck after
    -- locking the exact older balance, independently of the preview.
    v_reserved := private.deposit_reserved_empty_units(p_business_id,p_customer_id,v_kind,v_type);
    if v_reserved is null or v_reserved < 0 or v_count > v_before - v_reserved
    then raise exception 'Check the original deposit receipt for these empties' using errcode='40001'; end if;
    v_plan := v_plan || jsonb_build_array(jsonb_build_object('kind',v_kind,'type',v_type,
      'before',v_before,'credited',v_count,'remainingBeforeTodaySale',v_before-v_count));
  end loop;
  return v_plan;
end;
$lock$;
revoke all on function private.lock_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)
from public,anon,authenticated,service_role;
commit;
