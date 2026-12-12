-- Candidate only. Do not apply to production: no receiving, checkout or account
-- integration yet. The dedicated stock contains verified, unpaired bare crates,
-- never a copy of empty_crate_stock or brewery return pools.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.packing_bare_crate_stock (
  business_id uuid not null,
  crate_type_id uuid not null,
  quantity integer not null check (quantity >= 0),
  primary key (business_id, crate_type_id),
  foreign key (business_id, crate_type_id) references public.crate_types(business_id, id)
);
create table private.packing_crate_loans (
  business_id uuid not null,
  sale_id uuid not null,
  crate_type_id uuid not null,
  customer_id uuid not null,
  crate_label text not null check (btrim(crate_label) <> ''),
  issued integer not null check (issued > 0),
  returned integer not null default 0 check (returned >= 0 and returned <= issued),
  deposit_per_crate integer not null check (deposit_per_crate >= 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (business_id, sale_id, crate_type_id),
  foreign key (business_id, sale_id) references public.sales(business_id, id),
  foreign key (business_id, customer_id) references public.customers(business_id, id),
  foreign key (business_id, crate_type_id) references private.packing_bare_crate_stock(business_id, crate_type_id),
  check (issued::bigint * deposit_per_crate <= 2147483647)
);
create index packing_crate_loans_outstanding on private.packing_crate_loans(business_id, customer_id)
  where returned < issued;

create table private.packing_crate_returns (
  business_id uuid not null,
  request_id uuid not null,
  sale_id uuid not null,
  crate_type_id uuid not null,
  quantity integer not null check (quantity > 0),
  refund_eligible integer not null check (refund_eligible >= 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (business_id, request_id),
  foreign key (business_id, sale_id, crate_type_id)
    references private.packing_crate_loans(business_id, sale_id, crate_type_id)
);
create index packing_crate_returns_loan on private.packing_crate_returns(business_id, sale_id, crate_type_id);

alter table private.packing_bare_crate_stock enable row level security;
alter table private.packing_crate_loans enable row level security;
alter table private.packing_crate_returns enable row level security;
revoke all on private.packing_bare_crate_stock, private.packing_crate_loans, private.packing_crate_returns
  from public, anon, authenticated, service_role;

-- Invoker rights and no direct grants. Future sale writer must call in the
-- original transaction after matching the whole sale's request snapshot and
-- resolving the deposit and loose bottles server-side. Never expose standalone.
create function private.issue_packing_crate(p_business uuid, p_sale uuid, p_customer uuid,
  p_type uuid, p_quantity integer, p_deposit integer)
returns private.packing_crate_loans language plpgsql set search_path = ''
as $body$
declare
  v_loan private.packing_crate_loans;
  v_label text;
begin
  if p_business is null or p_sale is null or p_customer is null or p_type is null
    or p_quantity is null or p_quantity <= 0 or p_deposit is null or p_deposit < 0
    or p_quantity::bigint * p_deposit > 2147483647 then
    raise exception 'Invalid packing crate issue' using errcode = '22023';
  end if;
  perform 1 from public.sales s where s.business_id = p_business
    and s.id = p_sale and s.customer_id = p_customer for update;
  if not found then raise exception 'Packing sale not found' using errcode = '22023'; end if;

  select * into v_loan from private.packing_crate_loans
    where business_id = p_business and sale_id = p_sale and crate_type_id = p_type;
  if found then
    if v_loan.issued <> p_quantity or v_loan.deposit_per_crate <> p_deposit then
      raise exception 'Packing crate issue changed' using errcode = '22023';
    end if;
    return v_loan;
  end if;

  select t.name into v_label from public.crate_types t where t.business_id = p_business and t.id = p_type;
  if v_label is null or btrim(v_label) = '' then
    raise exception 'Packing crate type is unavailable' using errcode = '22023';
  end if;
  update private.packing_bare_crate_stock set quantity = quantity - p_quantity
    where business_id = p_business and crate_type_id = p_type and quantity >= p_quantity;
  if not found then raise exception 'Not enough verified bare crates' using errcode = '22023'; end if;
  insert into private.packing_crate_loans(business_id, sale_id, crate_type_id, customer_id, crate_label, issued, deposit_per_crate)
    values(p_business, p_sale, p_type, p_customer, v_label, p_quantity, p_deposit) returning * into v_loan;
  return v_loan;
end;
$body$;

-- The private account writer must authenticate/authorize the customer account
-- before invoking this. No cash/refund issuance or ordinary empty intake here.
create function private.return_packing_crate(p_business uuid, p_request uuid, p_sale uuid,
  p_customer uuid, p_type uuid, p_quantity integer)
returns private.packing_crate_returns language plpgsql set search_path = ''
as $body$
declare
  v_loan private.packing_crate_loans;
  v_event private.packing_crate_returns;
begin
  if p_business is null or p_request is null or p_sale is null or p_customer is null or p_type is null
    or p_quantity is null or p_quantity <= 0 then
    raise exception 'Invalid packing crate return' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('packing-return:' || p_business::text || ':' || p_request::text, 0));
  select * into v_loan from private.packing_crate_loans
    where business_id = p_business and sale_id = p_sale and crate_type_id = p_type and customer_id = p_customer
    for update;
  if not found then raise exception 'Packing loan not found' using errcode = '22023'; end if;

  select * into v_event from private.packing_crate_returns where business_id = p_business and request_id = p_request;
  if found then
    if v_event.sale_id <> p_sale or v_event.crate_type_id <> p_type or v_event.quantity <> p_quantity then
      raise exception 'Packing crate return changed' using errcode = '22023';
    end if;
    return v_event;
  end if;
  if p_quantity > v_loan.issued - v_loan.returned then
    raise exception 'Return only packing crates still owed' using errcode = '22023';
  end if;
  update private.packing_bare_crate_stock set quantity = quantity + p_quantity
    where business_id = p_business and crate_type_id = p_type;
  update private.packing_crate_loans set returned = returned + p_quantity
    where business_id = p_business and sale_id = p_sale and crate_type_id = p_type;
  insert into private.packing_crate_returns(business_id, request_id, sale_id, crate_type_id, quantity, refund_eligible)
    values(p_business, p_request, p_sale, p_type, p_quantity, p_quantity * v_loan.deposit_per_crate)
    returning * into v_event;
  return v_event;
end;
$body$;
revoke all on function private.issue_packing_crate(uuid,uuid,uuid,uuid,integer,integer),
  private.return_packing_crate(uuid,uuid,uuid,uuid,uuid,integer) from public, anon, authenticated, service_role;

-- This workflow is deliberately unavailable to application roles. Future
-- integration must use an owner-authorized, one-time physical review ID and
-- the existing audited stock-write contract. A typed stock count alone is
-- not evidence that any of its crates are unpaired. No stock is copied by
-- installing this candidate.
create table private.packing_crate_reclassifications (
  business_id uuid not null,
  review_id uuid not null,
  crate_type_id uuid not null,
  exact_before integer not null check (exact_before >= 0),
  quantity integer not null check (quantity > 0 and quantity <= exact_before),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (business_id, review_id),
  foreign key (business_id, crate_type_id)
    references private.packing_bare_crate_stock(business_id, crate_type_id)
);
create index packing_crate_reclassifications_stock
  on private.packing_crate_reclassifications(business_id, crate_type_id);
alter table private.packing_crate_reclassifications enable row level security;
revoke all on private.packing_crate_reclassifications from public, anon, authenticated, service_role;

create function private.reclassify_packing_bare_crates(p_business uuid, p_review uuid, p_type uuid,
  p_expected_exact integer, p_verified_bare integer)
returns private.packing_crate_reclassifications language plpgsql set search_path = ''
as $body$
declare v_transfer private.packing_crate_reclassifications;
begin
  if p_business is null or p_review is null or p_type is null
    or p_expected_exact is null or p_verified_bare is null
    or p_verified_bare < 1 or p_expected_exact < p_verified_bare then
    raise exception 'Invalid physical packing crate review' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('packing-reclassify:' || p_business::text || ':' || p_review::text, 0));
  select * into v_transfer from private.packing_crate_reclassifications
    where business_id = p_business and review_id = p_review;
  if found then
    if v_transfer.crate_type_id <> p_type or v_transfer.exact_before <> p_expected_exact
      or v_transfer.quantity <> p_verified_bare then
      raise exception 'Packing crate review already used' using errcode = '22023';
    end if;
    return v_transfer;
  end if;
  -- Conditional update locks the same exact row that an ordinary purchase
  -- spends. A wait on another transaction must recheck the reviewed count.
  update public.empty_crate_stock set quantity = quantity - p_verified_bare
    where business_id = p_business and crate_type_id = p_type and quantity = p_expected_exact;
  if not found then raise exception 'Exact crate stock changed; review the physical count again' using errcode = '40001'; end if;
  insert into private.packing_bare_crate_stock(business_id, crate_type_id, quantity)
    values(p_business, p_type, p_verified_bare)
    on conflict (business_id, crate_type_id) do update
      set quantity = packing_bare_crate_stock.quantity + excluded.quantity;
  insert into private.packing_crate_reclassifications(business_id, review_id, crate_type_id, exact_before, quantity)
    values(p_business, p_review, p_type, p_expected_exact, p_verified_bare) returning * into v_transfer;
  return v_transfer;
end;
$body$;
revoke all on function private.reclassify_packing_bare_crates(uuid,uuid,uuid,integer,integer)
  from public, anon, authenticated, service_role;
-- Original issue facts only. A return or current catalogue rename must not
-- rewrite the issued receipt. The future outer receipt reader must authorize
-- access to the exact sale before it calls this private invoker routine.
create function private.packing_crates_for_receipt(p_business uuid, p_sale uuid)
returns jsonb language sql stable set search_path = ''
as $body$
  select coalesce(jsonb_agg(jsonb_build_object(
    'crateTypeId', crate_type_id, 'name', crate_label, 'quantity', issued,
    'depositPerCrate', deposit_per_crate, 'depositTotal', issued::bigint * deposit_per_crate
  ) order by crate_type_id), '[]'::jsonb)
  from private.packing_crate_loans
  where business_id = p_business and sale_id = p_sale;
$body$;
revoke all on function private.packing_crates_for_receipt(uuid,uuid) from public, anon, authenticated, service_role;

-- Outstanding alone, separately from ordinary empty returns and money owed.
-- Readers must authorize the exact depot/customer before invoking this
-- private routine; no browser/API role may call it directly.
create function private.packing_crates_for_account(p_business uuid, p_customer uuid)
returns jsonb language sql stable set search_path = ''
as $body$
  select jsonb_build_object(
    'outstandingCrates', coalesce(sum(issued - returned),0),
    'loans', coalesce(jsonb_agg(jsonb_build_object(
      'saleId', sale_id, 'crateTypeId', crate_type_id, 'name', crate_label,
      'quantityOwed', issued - returned, 'depositPerCrate', deposit_per_crate
    ) order by created_at, sale_id, crate_type_id), '[]'::jsonb)
  )
  from private.packing_crate_loans
  where business_id = p_business and customer_id = p_customer and returned < issued;
$body$;
revoke all on function private.packing_crates_for_account(uuid,uuid) from public, anon, authenticated, service_role;
commit;
