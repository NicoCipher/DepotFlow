-- Opt-in follow-up to candidate-customer-empty-intake.sql. Adds no opening
-- balances or inventory by itself. This pool is not physical-SKU stock.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create table private.brewery_surplus_empty_stock (
  business_id uuid not null,
  intake_request_id uuid not null,
  brewery text not null check (brewery in ('NB','IB','GN')),
  quantity integer not null check (quantity between 1 and 9999),
  actor_id uuid not null references auth.users(id) on delete restrict,
  recorded_at timestamptz not null default statement_timestamp(),
  primary key (business_id,intake_request_id,brewery),
  foreign key (business_id,intake_request_id)
    references private.customer_empty_intake_receipts(business_id,request_id) on delete restrict
);
create index customer_empty_intake_stock_candidates_idx on private.customer_empty_intake_receipts
  (business_id,recorded_at desc,request_id);
alter table private.brewery_surplus_empty_stock enable row level security;
revoke all on private.brewery_surplus_empty_stock from public,anon,authenticated,service_role;

create function private.record_brewery_surplus_empty_stock(
  p_business_id uuid,p_intake_request_id uuid,p_surplus jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $record$
declare
  v_actor uuid := auth.uid();
  v_receipt jsonb;
  v_saved jsonb;
begin
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=v_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'This depot is unavailable' using errcode='42501'; end if;

  -- Serializes duplicate and concurrent submissions regardless of browser request ID.
  select r.receipt into v_receipt from private.customer_empty_intake_receipts r
    where r.business_id=p_business_id and r.request_id=p_intake_request_id for update;
  if not found then raise exception 'This return is unavailable' using errcode='42501'; end if;

  if jsonb_typeof(p_surplus) is distinct from 'object' or p_surplus='{}'::jsonb
    or octet_length(p_surplus::text)>80 then
    raise exception 'Enter complete surplus sets' using errcode='22023';
  end if;
  if exists(select from jsonb_each(p_surplus) p(brewery,qty)
    where p.brewery not in ('NB','IB','GN') or jsonb_typeof(p.qty) is distinct from 'number'
      or p.qty::text !~ '^[1-9][0-9]{0,3}$') then
    raise exception 'Enter positive whole counts by brewery' using errcode='22023';
  end if;
  select jsonb_object_agg(a.brewery,a.quantity) into v_saved from private.brewery_surplus_empty_stock a
    where a.business_id=p_business_id and a.intake_request_id=p_intake_request_id;
  if v_saved is not null then
    if v_saved<>p_surplus then
      raise exception 'Surplus was already posted for this return' using errcode='23505';
    end if;
  else
    if exists(select from jsonb_each_text(p_surplus) p(brewery,qty)
      where p.qty::integer > coalesce((
        select (c->>'quantity')::integer from jsonb_array_elements(v_receipt->'complete') c
        where c->>'brewery'=p.brewery),0)) then
      raise exception 'Surplus exceeds the complete sets on this return' using errcode='22023';
    end if;
    insert into private.brewery_surplus_empty_stock(business_id,intake_request_id,brewery,quantity,actor_id)
      select p_business_id,p_intake_request_id,p.brewery,p.qty::integer,v_actor
      from jsonb_each_text(p_surplus) p(brewery,qty);
  end if;
  return jsonb_build_object('requestId',p_intake_request_id,'surplus',p_surplus);
end;
$record$;

create function private.owner_brewery_surplus_empty_stock(p_business_id uuid,p_include_returns boolean,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $read$
begin
  if not public.can_record_customer_empty_intake(p_business_id) then
    raise exception 'This depot is unavailable' using errcode='42501';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'Invalid return page' using errcode='22023';
  end if;
  return jsonb_build_object(
    'totals',coalesce((select jsonb_object_agg(x.brewery,x.quantity) from (
      select a.brewery,sum(a.quantity) as quantity from private.brewery_surplus_empty_stock a
      where a.business_id=p_business_id group by a.brewery
    ) x),'{}'::jsonb),
    'returns',case when p_include_returns is true then coalesce((
      select jsonb_agg(jsonb_build_object(
        'requestId',r.request_id,'customer',r.name,'date',r.business_date,'complete',r.receipt->'complete'
      ) order by r.recorded_at desc,r.request_id)
      from (
        select i.request_id,c.name,i.business_date,i.receipt,i.recorded_at
        from private.customer_empty_intake_receipts i
        join public.customers c on c.business_id=i.business_id and c.id=i.customer_id
        where i.business_id=p_business_id and jsonb_array_length(i.receipt->'complete')>0
          and not exists(select from private.brewery_surplus_empty_stock a
            where a.business_id=i.business_id and a.intake_request_id=i.request_id)
        order by i.recorded_at desc,i.request_id limit 21 offset p_offset
      ) r
    ),'[]'::jsonb) else '[]'::jsonb end);
end;
$read$;

create function public.record_brewery_surplus_empty_stock(p_business_id uuid,p_intake_request_id uuid,p_surplus jsonb)
returns jsonb language sql security invoker set search_path='' as $record$
  select private.record_brewery_surplus_empty_stock(p_business_id,p_intake_request_id,p_surplus);
$record$;
create function public.owner_brewery_surplus_empty_stock(p_business_id uuid,p_include_returns boolean,p_offset integer default 0)
returns jsonb language sql security invoker stable set search_path='' as $read$
  select private.owner_brewery_surplus_empty_stock(p_business_id,p_include_returns,p_offset);
$read$;

revoke all on function private.record_brewery_surplus_empty_stock(uuid,uuid,jsonb),
  public.record_brewery_surplus_empty_stock(uuid,uuid,jsonb),
  private.owner_brewery_surplus_empty_stock(uuid,boolean,integer),
  public.owner_brewery_surplus_empty_stock(uuid,boolean,integer) from public,anon,authenticated,service_role;
grant execute on function private.record_brewery_surplus_empty_stock(uuid,uuid,jsonb),
  public.record_brewery_surplus_empty_stock(uuid,uuid,jsonb),
  private.owner_brewery_surplus_empty_stock(uuid,boolean,integer),
  public.owner_brewery_surplus_empty_stock(uuid,boolean,integer) to authenticated;
commit;
