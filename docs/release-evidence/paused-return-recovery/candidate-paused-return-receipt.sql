-- Staged evidence only. Not a migration; the signed checkout loads this only
-- into its disposable loopback database after installing the V2 candidate.
begin;

create function private.find_paused_customer_return_v2(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_business_date date,
  p_complete jsonb, p_bare jsonb, p_loose jsonb, p_bottle_credits jsonb, p_crate_credit jsonb
) returns jsonb language plpgsql stable security definer set search_path='' as $read$
declare
  actor uuid := auth.uid();
  held jsonb;
  crate uuid;
  held_expected integer;
  applied integer;
  confirmation jsonb;
begin
  if actor is null or p_business_id is null or p_customer_id is null
     or p_request_id is null or p_business_date is null then
    return null;
  end if;
  if not exists (
    select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join public.customers c on c.business_id=b.id and c.id=p_customer_id and c.archived_at is null
    where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
      -- A missing or unreadable configuration is not proof of an explicit pause.
      and exists (
        select 1 from private.customer_return_v2_gate g where g.business_id=b.id and g.enabled is false
      )
  ) then return null; end if;

  if jsonb_typeof(p_complete) is distinct from 'array'
     or jsonb_typeof(p_bare) is distinct from 'array'
     or jsonb_typeof(p_loose) is distinct from 'array'
     or jsonb_typeof(p_bottle_credits) is distinct from 'array' then
    return null;
  end if;
  held := jsonb_build_object('date',p_business_date,'complete',p_complete,
    'bare',p_bare,'loose',p_loose,'credits',p_bottle_credits);
  -- Match the writer's bounded canonical input and its typed crate triple.
  if octet_length(held::text)>32768 then return null; end if;
  if p_crate_credit is not null then
    if jsonb_typeof(p_crate_credit) is distinct from 'object' then return null; end if;
    if octet_length(p_crate_credit::text)>256
       or (p_crate_credit - array['crateId','expectedOwed','quantity'])<>'{}'::jsonb
       or coalesce(p_crate_credit->>'crateId','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
       or jsonb_typeof(p_crate_credit->'expectedOwed') is distinct from 'number'
       or jsonb_typeof(p_crate_credit->'quantity') is distinct from 'number'
       or coalesce(p_crate_credit->>'expectedOwed','') !~ '^[1-9][0-9]{0,8}$'
       or coalesce(p_crate_credit->>'quantity','') !~ '^[1-9][0-9]{0,3}$' then
      return null;
    end if;
    crate := (p_crate_credit->>'crateId')::uuid;
    held_expected := (p_crate_credit->>'expectedOwed')::integer;
    applied := (p_crate_credit->>'quantity')::integer;
  end if;

  select jsonb_build_object('requestId',r.request_id,'stockPostingVersion',2)
    || case when k.request_id is null then '{}'::jsonb else
         jsonb_build_object('crateCredit',k.quantity,'crateRemaining',k.expected-k.quantity) end
    into confirmation
  from private.customer_empty_intake_receipts r
  join private.customer_return_v2_stock_receipts v using (business_id,request_id)
  left join private.customer_return_v2_crate_credit k using (business_id,request_id)
  where r.business_id=p_business_id and r.customer_id=p_customer_id and r.request_id=p_request_id
    and r.actor_id=actor and r.business_date=p_business_date and r.input=held
    and r.receipt->'requestId'=to_jsonb(r.request_id)
    and r.receipt->'businessDate'=to_jsonb(r.business_date)
    and r.receipt->'complete'=p_complete and r.receipt->'bare'=p_bare and r.receipt->'loose'=p_loose
    and (
      (p_crate_credit is null and k.request_id is null)
      or (p_crate_credit is not null and k.customer_id=p_customer_id and k.actor_id=actor
        and k.crate_id=crate and k.expected=held_expected and k.quantity=applied)
    );
  -- A miss is intentionally indistinguishable from unsaved/private/in-flight.
  return confirmation;
end
$read$;

create function public.find_paused_customer_return_v2(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_business_date date,
  p_complete jsonb, p_bare jsonb, p_loose jsonb, p_bottle_credits jsonb, p_crate_credit jsonb
) returns jsonb language sql stable security invoker set search_path='' as $rpc$
  select private.find_paused_customer_return_v2($1,$2,$3,$4,$5,$6,$7,$8,$9)
$rpc$;

revoke all on function private.find_paused_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb),
  public.find_paused_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.find_paused_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb),
  public.find_paused_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb) to authenticated;
commit;
