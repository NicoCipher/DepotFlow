-- Isolated candidate. Do not install until exact shared-writer integration
-- and the signed checkout/recovery path pass against the released baseline.
begin;
set local lock_timeout = '5s';

-- No independent switch, data backfill, or wider sale permission.
create function public.owner_split_owed_empties_available(p_business_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select auth.uid() is not null and p_business_id is not null
    and public.owner_empties_settlement_available(p_business_id) is true;
$$;
revoke all on function public.owner_split_owed_empties_available(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.owner_split_owed_empties_available(uuid) to authenticated;

create function public.save_business_split_sale_with_empties_owed(
  p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
  p_paid numeric,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_tenders jsonb
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  receipt jsonb;
begin
  if actor is null or p_business_id is null or p_request_id is null or p_customer_id is null
     or private.full_checkout_pilot_allowed(p_business_id) is not true
     or private.lock_empties_settlement_checkout_pilot(p_business_id) is not true
  then raise exception using errcode='42501',message='This one-off empties choice is unavailable for this depot.'; end if;

  -- These are inputs to the two existing authoritative validations, not
  -- session settings. The sale writer includes both in its immutable request
  -- payload and acquires its existing per-depot/request advisory lock.
  insert into private.owe_empties_checkout_attempts(tx,business_id,request_id,customer_id,actor_id)
    values(pg_catalog.txid_current(),p_business_id,p_request_id,p_customer_id,actor);
  receipt := public.save_business_split_sale(
    p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,
    p_lines,p_returned_crates,p_returned_bottles,p_tenders,null,null,null
  );
  delete from private.owe_empties_checkout_attempts where tx=pg_catalog.txid_current();
  return receipt;
end;
$$;
revoke all on function public.save_business_split_sale_with_empties_owed(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.save_business_split_sale_with_empties_owed(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb) to authenticated;
commit;
