-- Standalone staged update; not part of the historic Phase A replay.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- A receipt attributes one payment to a sale; it never rewrites either original.
create table private.depot_sale_payments (
  business_id uuid not null,
  customer_id uuid not null,
  sale_id uuid not null references public.sales(id),
  payment_id uuid primary key references public.customer_payments(id),
  request_id uuid not null,
  amount integer not null check (amount > 0),
  actor_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, request_id)
);
alter table private.depot_sale_payments enable row level security;
revoke all on private.depot_sale_payments from public, anon, authenticated, service_role;
create index depot_sale_payments_by_sale on private.depot_sale_payments(business_id,sale_id);

create function private.read_depot_sale_payments(p_depot uuid,p_sales uuid[],p_day date,p_offer uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_totals jsonb;
  v_offers jsonb := '[]';
  v_day numeric := 0;
begin
  if not coalesce(cardinality(p_sales),0)<=100
    or not exists(select 1 from private.business_memberships m
      join private.businesses b on b.id=m.business_id
      where m.business_id=p_depot and m.user_id=auth.uid()
        and m.status='active' and m.member_kind='owner'
        and b.status='active' and b.legacy_singleton is null) then
    raise exception 'Depot payment access unavailable' using errcode='42501';
  end if;
  select coalesce(jsonb_object_agg(x.sale_id,x.amount),'{}'::jsonb) into v_totals
    from (
      select a.sale_id,sum(a.amount) amount
      from private.depot_sale_payments a
      join public.sales s on s.id=a.sale_id and s.business_id=a.business_id and s.customer_id=a.customer_id
      join public.customer_payments p on p.id=a.payment_id and p.business_id=a.business_id and p.customer_id=a.customer_id
      where a.business_id=p_depot and a.sale_id=any(p_sales)
        and p.receipt_status='valid' and s.receipt_status='valid'
      group by a.sale_id
    ) x;
  if p_day is not null then
    select coalesce(sum(a.amount),0) into v_day
      from private.depot_sale_payments a
      join public.sales s on s.id=a.sale_id and s.business_id=a.business_id and s.customer_id=a.customer_id
      join public.customer_payments p on p.id=a.payment_id and p.business_id=a.business_id and p.customer_id=a.customer_id
      where a.business_id=p_depot and s.business_date=p_day and p.business_date=p_day
        and p.receipt_status='valid' and s.receipt_status='valid';
  end if;
  if p_offer is not null and p_offer=any(p_sales) then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.business_date desc,x.id),'[]'::jsonb) into v_offers
      from (
        select p.id,p.receipt_number,p.business_date,p.amount,p.method
        from public.sales s
        join public.customer_payments p on p.business_id=s.business_id and p.customer_id=s.customer_id
        where s.id=p_offer and s.business_id=p_depot and s.receipt_status='valid'
          and p.receipt_status='valid' and p.business_date>=s.business_date
          -- Filter against the current sale remainder before taking the newest 25.
          and p.amount <= s.total_amount - s.paid_amount
            - coalesce((v_totals->>s.id::text)::numeric,0)
          and not exists(select 1 from private.depot_sale_payments a where a.payment_id=p.id)
          and not exists(select 1 from public.sales other where other.business_id=p_depot
            and other.customer_id=p.customer_id and other.account_receipt->>'debtPaymentReference'=p.receipt_number)
        order by p.business_date desc,p.created_at desc,p.id
        limit 25
      ) x;
  end if;
  return jsonb_build_object('paidLater',v_totals,'dayAmount',v_day,'offers',v_offers);
end; $$;

create function private.apply_depot_sale_payment(
  p_depot uuid,p_sale uuid,p_request uuid,p_existing uuid,p_amount integer,p_day date,p_method text
) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_payment public.customer_payments%rowtype;
  v_link private.depot_sale_payments%rowtype;
  v_remaining numeric;
  v_saved jsonb;
begin
  if v_actor is null or p_request is null or p_amount is null or p_amount<=0
    or not coalesce(public.can_record_business_customer_payment(p_depot),false) then
    raise exception 'Depot payment access unavailable' using errcode='42501';
  end if;
  perform 1 from private.legacy_write_scope_gate where enabled is true for share;
  if not found then raise exception 'Depot payment access unavailable' using errcode='42501'; end if;
  -- Production uses the scoped checkout lock with broad switches OFF.
  -- Historical pre-pilot schemas still use the canonical broad payment gate.
  if to_regprocedure('private.lock_full_checkout_pilot(uuid)') is not null then
    if not private.lock_full_checkout_pilot(p_depot) then
      raise exception 'Depot payment access unavailable' using errcode='42501';
    end if;
  else
    perform 1 from private.business_customer_payment_gate where enabled is true for share;
    if not found then raise exception 'Depot payment access unavailable' using errcode='42501'; end if;
  end if;
  -- Same request cannot race across sales or be silently reused with new details.
  perform pg_advisory_xact_lock(hashtextextended('sale-payment:'||p_depot::text||':'||p_request::text,0));
  select * into v_sale from public.sales where id=p_sale and business_id=p_depot for update;
  if not found or v_sale.customer_id is null or v_sale.business_date is null
     or v_sale.receipt_status is distinct from 'valid' then
    raise exception 'This sale is not available for payment' using errcode='22023';
  end if;
  -- Lock the customer before payment-row locks, including the record-new branch.
  perform 1 from public.customers where id=v_sale.customer_id and business_id=p_depot
    and archived_at is null for update;
  if not found then raise exception 'This customer is not available' using errcode='22023'; end if;
  select * into v_link from private.depot_sale_payments where business_id=p_depot and request_id=p_request;
  if found then
    select * into v_payment from public.customer_payments where id=v_link.payment_id;
    if v_link.sale_id is distinct from p_sale or v_link.amount is distinct from p_amount
      or v_payment.receipt_status is distinct from 'valid'
      or (p_existing is not null and (v_link.payment_id is distinct from p_existing or p_day is not null or p_method is not null))
      or (p_existing is null and (v_payment.request_id is distinct from p_request
        or v_payment.business_date is distinct from p_day or v_payment.method is distinct from p_method)) then
      raise exception 'This payment request was already used' using errcode='22023';
    end if;
    return v_link.payment_id;
  end if;
  select v_sale.total_amount-v_sale.paid_amount-coalesce(sum(a.amount),0) into v_remaining
    from private.depot_sale_payments a
    join public.customer_payments p on p.id=a.payment_id
    where a.business_id=p_depot and a.sale_id=p_sale and p.receipt_status='valid';
  if v_remaining is null or p_amount>v_remaining then
    raise exception 'Payment is more than the amount still due on this sale' using errcode='22023';
  end if;
  if p_existing is null then
    if p_day is null or p_day<v_sale.business_date then
      raise exception 'Payment date cannot be earlier than the sale' using errcode='22023';
    end if;
    -- Reuse the real receipt + outstanding-balance transaction, not a second ledger.
    v_saved := public.record_business_customer_payment(p_depot,p_request,v_sale.customer_id,p_amount,p_day,p_method);
    select * into v_payment from public.customer_payments where id=(v_saved->>'paymentId')::uuid for update;
  else
    if p_day is not null or p_method is not null then
      raise exception 'An existing receipt keeps its original date and method' using errcode='22023';
    end if;
    select * into v_payment from public.customer_payments
      where id=p_existing and business_id=p_depot and customer_id=v_sale.customer_id for update;
  end if;
  if v_payment.id is null or v_payment.business_id is distinct from p_depot
      or v_payment.customer_id is distinct from v_sale.customer_id
      or v_payment.receipt_status is distinct from 'valid'
      or v_payment.business_date is null or v_payment.business_date<v_sale.business_date
      or p_amount>v_payment.amount
      or (p_existing is not null and p_amount<>v_payment.amount)
      or (p_existing is null and coalesce((v_saved->>'savedReplay')::boolean,false))
      or exists(select 1 from private.depot_sale_payments a where a.payment_id=v_payment.id)
      or exists(select 1 from public.sales other where other.business_id=p_depot and other.customer_id=v_sale.customer_id
        and other.account_receipt->>'debtPaymentReference'=v_payment.receipt_number) then
    raise exception 'This receipt is not available for this sale' using errcode='22023';
  end if;
  insert into private.depot_sale_payments(business_id,customer_id,sale_id,payment_id,request_id,amount,actor_id)
    values(p_depot,v_sale.customer_id,p_sale,v_payment.id,p_request,p_amount,v_actor);
  return v_payment.id;
end; $$;

create function public.read_depot_sale_payments(p_depot uuid,p_sales uuid[],p_day date,p_offer uuid)
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.read_depot_sale_payments(p_depot,p_sales,p_day,p_offer) $$;
create function public.apply_depot_sale_payment(
  p_depot uuid,p_sale uuid,p_request uuid,p_existing uuid,p_amount integer,p_day date,p_method text
) returns uuid language sql volatile security invoker set search_path=''
as $$ select private.apply_depot_sale_payment(p_depot,p_sale,p_request,p_existing,p_amount,p_day,p_method) $$;

revoke all on function private.read_depot_sale_payments(uuid,uuid[],date,uuid),
  public.read_depot_sale_payments(uuid,uuid[],date,uuid),
  private.apply_depot_sale_payment(uuid,uuid,uuid,uuid,integer,date,text),
  public.apply_depot_sale_payment(uuid,uuid,uuid,uuid,integer,date,text)
  from public, anon, authenticated, service_role;
grant execute on function private.read_depot_sale_payments(uuid,uuid[],date,uuid),
  public.read_depot_sale_payments(uuid,uuid[],date,uuid),
  private.apply_depot_sale_payment(uuid,uuid,uuid,uuid,integer,date,text),
  public.apply_depot_sale_payment(uuid,uuid,uuid,uuid,integer,date,text)
  to authenticated;
commit;
