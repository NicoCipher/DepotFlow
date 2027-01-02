-- Disposable model only: connection-local, no SECURITY DEFINER or grants.
-- A NULL result means unresolved, not unrecorded. Never submit a new request.
create function pg_temp.lookup_saved_return(
  d uuid, c uuid, req uuid, dt date, complete jsonb, bare jsonb, loose jsonb,
  credits jsonb, crate_credit jsonb
) returns jsonb language sql stable set search_path='' as $read$
  select jsonb_build_object('requestId',r.request_id,'stockPostingVersion',2)
    || case when k.request_id is null then '{}'::jsonb else
       jsonb_build_object('crateCredit',k.quantity,'crateRemaining',k.expected-k.quantity) end
  from private.customer_empty_intake_receipts r
  join private.customer_return_v2_stock_receipts v using (business_id,request_id)
  left join private.customer_return_v2_crate_credit k using (business_id,request_id)
  where r.business_id=d and r.customer_id=c and r.request_id=req
    and r.actor_id=auth.uid() and r.business_date=dt
    and exists(select 1 from private.business_memberships m
      join private.businesses b on b.id=m.business_id
      join public.customers u on u.business_id=b.id and u.id=c and u.archived_at is null
      where b.id=d and m.user_id=auth.uid() and m.member_kind='owner'
        and m.status='active' and b.status='active' and b.legacy_singleton is null
        and exists(select 1 from private.customer_return_v2_gate g where g.business_id=b.id and g.enabled is not null))
    and jsonb_typeof(complete)='array' and jsonb_typeof(bare)='array'
    and jsonb_typeof(loose)='array' and jsonb_typeof(credits)='array'
    and r.input=jsonb_build_object('date',dt,'complete',complete,'bare',bare,'loose',loose,'credits',credits)
    and r.receipt->>'requestId'=req::text and r.receipt->>'businessDate'=dt::text
    and r.receipt->'complete'=complete and r.receipt->'bare'=bare and r.receipt->'loose'=loose
    and (
      (crate_credit is null and k.request_id is null)
      or
      (k.customer_id=c and k.actor_id=auth.uid()
        and jsonb_typeof(crate_credit)='object'
        and lower(crate_credit->>'crateId')=k.crate_id::text
        and crate_credit->>'expectedOwed' ~ '^[1-9][0-9]{0,8}$'
        and crate_credit->>'quantity' ~ '^[1-9][0-9]{0,3}$'
        and (crate_credit-'crateId')=jsonb_build_object('expectedOwed',k.expected,'quantity',k.quantity))
    );
$read$;
