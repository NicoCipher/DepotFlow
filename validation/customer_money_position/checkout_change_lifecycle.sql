-- Isolated release candidate, not a production migration.
begin;
set local lock_timeout = '5s';

create table private.customer_change_events (
  sale_id uuid not null,
  business_id uuid not null,
  customer_id uuid not null,
  actor_id uuid,
  request_id uuid not null,
  kind text not null check (kind in ('opened','paid')),
  origin text not null check (origin in ('sale','owner')),
  recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (sale_id, kind)
);
create unique index customer_change_owner_request on private.customer_change_events (business_id, request_id) where origin='owner';
alter table private.customer_change_events enable row level security;
revoke all on private.customer_change_events from public, anon, authenticated, service_role;

create function private.record_new_customer_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.amount > 0 then
    insert into private.customer_change_events(sale_id,business_id,customer_id,request_id,actor_id,kind,origin)
    values (new.sale_id,new.business_id,new.customer_id,new.request_id,auth.uid(),'opened','sale');
  end if;
  return new;
end $$;
revoke all on function private.record_new_customer_change() from public, anon, authenticated, service_role;
create trigger record_new_customer_change after insert on private.unpaid_sale_change_receipts
for each row execute function private.record_new_customer_change();

create function private.assert_customer_change_owner(p_business_id uuid,p_customer_id uuid,p_write boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Same owner membership and checkout payment permission the account already uses.
  if auth.uid() is null or p_business_id is null or p_customer_id is null
    or not coalesce(public.can_record_business_customer_payment(p_business_id),false) then
    raise exception 'Customer balance is unavailable' using errcode='42501';
  end if;
  perform 1 from public.customers c
    where c.id=p_customer_id and c.business_id=p_business_id
      and (not p_write or c.archived_at is null)
    for share;
  if not found then
    raise exception 'Customer balance is unavailable' using errcode='42501';
  end if;
end $$;
revoke all on function private.assert_customer_change_owner(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function public.read_business_customer_money_position(p_business_id uuid,p_customer_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform private.assert_customer_change_owner(p_business_id,p_customer_id,false);
  with change_receipts as materialized (
    select s.id as sale_id,s.receipt_number,s.business_date,r.amount,
      case when paid.sale_id is not null then 'paid'
           when opened.sale_id is not null then 'open'
           else 'review' end as status
    from private.unpaid_sale_change_receipts r
    join public.sales s on s.id=r.sale_id and s.business_id=r.business_id and s.customer_id=r.customer_id
    left join private.customer_change_events paid on paid.sale_id=r.sale_id and paid.business_id=r.business_id and paid.customer_id=r.customer_id and paid.kind='paid'
    left join private.customer_change_events opened on opened.sale_id=r.sale_id and opened.business_id=r.business_id and opened.customer_id=r.customer_id and opened.kind='opened'
    where r.business_id=p_business_id and r.customer_id=p_customer_id and r.amount>0
      and s.receipt_status='valid'
  )
  select pg_catalog.jsonb_build_object(
    'customer_owes',coalesce((select amount from public.money_owed where business_id=p_business_id and customer_id=p_customer_id),0),
    'depot_owes',case when exists(select 1 from change_receipts where status='review') then null
      else coalesce((select sum(amount) from change_receipts where status='open'),0) end,
    'review_count',(select count(*) from change_receipts where status='review'),
    'open_count',(select count(*) from change_receipts where status='open'),
    'receipts',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by (q.status='review') desc,q.business_date desc nulls last,q.sale_id) from (
      select * from change_receipts where status in ('review','open')
      order by (status='review') desc,business_date desc nulls last,sale_id limit 20
    ) q),'[]'::jsonb))
  into v_result;
  return v_result;
end $$;
revoke all on function public.read_business_customer_money_position(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_business_customer_money_position(uuid,uuid) to authenticated;

create function public.record_business_customer_change_status(
  p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_request_id uuid,p_kind text
) returns text language plpgsql security definer set search_path = '' as $$
declare v_sale uuid;
begin
  perform private.assert_customer_change_owner(p_business_id,p_customer_id,true);
  if p_sale_id is null or p_request_id is null or p_kind is null or p_kind not in ('opened','paid') then
    raise exception 'Invalid change confirmation' using errcode='22023';
  end if;
  select s.id into v_sale from public.sales s
    join private.unpaid_sale_change_receipts r on r.sale_id=s.id and r.business_id=s.business_id and r.customer_id=s.customer_id and r.amount>0
    where s.id=p_sale_id and s.business_id=p_business_id and s.customer_id=p_customer_id
      and s.receipt_status='valid' for update of s;
  if not found then raise exception 'Change receipt is unavailable' using errcode='42501'; end if;

  -- A request is only reusable for the same exact confirmation.
  if exists (select 1 from private.customer_change_events e where e.business_id=p_business_id and e.request_id=p_request_id and e.origin='owner'
            and (e.sale_id<>p_sale_id or e.kind<>p_kind)) then
    raise exception 'Change confirmation already used' using errcode='23505';
  end if;
  if exists(select 1 from private.customer_change_events where sale_id=v_sale and kind='paid') then
    return 'already_paid';
  end if;
  if p_kind='opened' and exists(select 1 from private.customer_change_events where sale_id=v_sale and kind='opened') then
    return 'already_open';
  end if;
  insert into private.customer_change_events(sale_id,business_id,customer_id,actor_id,request_id,kind,origin)
    values(v_sale,p_business_id,p_customer_id,auth.uid(),p_request_id,p_kind,'owner');
  return case when p_kind='opened' then 'opened' else 'paid' end;
end $$;
revoke all on function public.record_business_customer_change_status(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.record_business_customer_change_status(uuid,uuid,uuid,uuid,text) to authenticated;
commit;
