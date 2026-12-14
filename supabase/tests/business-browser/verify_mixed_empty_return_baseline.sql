-- Existing writer baseline, disposable checkout lane only. Never a rollout.
\if :{?depotflow_disposable_mixed_return_probe}
\else
  \quit 3
\endif
begin;
do $probe$
declare
  d constant uuid:='a7300000-0000-4000-9000-000000000001';
  c constant uuid:='a7300000-0000-4000-9000-000000000051';
  crate constant uuid:='e2258000-0000-4000-9000-000000000112';
  req uuid:=gen_random_uuid();
  who uuid;
  kind text;
  today date:=(now() at time zone 'Africa/Lagos')::date;
  sets jsonb:='[{"brewery":"NB","quantity":3}]';
  bare jsonb:=jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1));
  loose jsonb;
  got jsonb;
  again jsonb;
  ready integer;
  crate_before integer;
  bottle_before integer;
  debts_before jsonb;
begin
  select user_id into strict who from private.business_memberships
    where business_id=d and member_kind='owner' and status='active';
  select bottle_type into strict kind from public.products
    where business_id=d and bottles_returnable and bottle_type is not null order by bottle_type limit 1;
  loose:=jsonb_build_array(jsonb_build_object('bottleType',kind,'quantity',4));
  perform set_config('request.jwt.claim.sub',who::text,true);
  if public.can_record_customer_empty_intake(d) is distinct from true then
    raise exception 'Existing disposable intake capability is not present';
  end if;
  select coalesce(sum(quantity),0) into ready from private.brewery_surplus_empty_stock where business_id=d and brewery='NB';
  select quantity into crate_before from public.empty_crate_stock where business_id=d and crate_type_id=crate;
  select quantity into bottle_before from public.empty_bottle_stock where business_id=d and bottle_type=kind;
  select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) into debts_before from (
    select 'bottle' as bucket,to_jsonb(b) as row from public.bottle_obligations b where b.business_id=d and b.customer_id=c
    union all select 'crate',to_jsonb(k) from public.crate_obligations k where k.business_id=d and k.customer_id=c
  ) x;
  got:=public.record_customer_empty_intake(d,c,req,today,sets,bare,loose,'[]');
  again:=public.record_customer_empty_intake(d,c,req,today,sets,bare,loose,'[]');
  if got is distinct from again or got->>'requestId' is distinct from req::text
      or got->'complete' is distinct from sets or got->'bare' is distinct from bare or got->'loose' is distinct from loose
      or got->'bottleCredits' is distinct from '[]'::jsonb or got->>'stockPosted' is distinct from 'true'
    then raise exception 'Existing mixed receipt or retry contract changed'; end if;
  if (select coalesce(sum(quantity),0) from private.brewery_surplus_empty_stock where business_id=d and brewery='NB') is distinct from (ready+3)::bigint
    then raise exception 'Existing full sets did not post exactly once'; end if;
  if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from crate_before
     or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind) is distinct from bottle_before
    then raise exception 'This baseline is no longer current: bare or loose stock moved'; end if;
  if (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from (
    select 'bottle' as bucket,to_jsonb(b) as row from public.bottle_obligations b where b.business_id=d and b.customer_id=c
    union all select 'crate',to_jsonb(k) from public.crate_obligations k where k.business_id=d and k.customer_id=c
  ) x) is distinct from debts_before then raise exception 'A stock-only return touched customer debt'; end if;
  raise notice 'PASS baseline: mixed return receipt and retry include 3 full sets, 1 bare crate, 4 loose bottles, but only the full sets post to physical stock; debt unchanged';
end $probe$;
rollback;
