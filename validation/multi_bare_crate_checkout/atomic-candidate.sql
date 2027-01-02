-- Disposable proof. Do not install: live guard integration and signed checkout
-- recovery must be verified before adding a public entry point.
begin;
set local lock_timeout='5s';

create table private.checkout_bare_crate_receipts (
  sale_id uuid primary key references public.sales(id),
  business_id uuid not null, request_id uuid not null, customer_id uuid not null,
  actor_id uuid not null,
  selection jsonb not null check (jsonb_typeof(selection)='array'),
  tenders jsonb not null check (jsonb_typeof(tenders)='array'),
  owes_empties boolean not null,
  unique(business_id,request_id)
);
create table private.checkout_bare_crate_lines (
  sale_id uuid references private.checkout_bare_crate_receipts(sale_id),
  crate_type_id uuid references public.crate_types(id),
  quantity integer not null check (quantity between 1 and 100),
  stock_reviewed integer not null, returned_same_type integer not null check(returned_same_type>=0),
  stock_before integer not null, stock_after integer not null,
  owed_before integer not null check(owed_before>=0), owed_after integer not null,
  check (stock_reviewed>=quantity and stock_before::bigint=stock_reviewed::bigint+returned_same_type
    and stock_after=stock_before-quantity),
  check (owed_after::bigint=owed_before::bigint+quantity),
  primary key(sale_id,crate_type_id)
);
create table private.checkout_bare_crate_attempts (
  tx bigint not null, sale_id uuid not null, crate_type_id uuid not null,
  primary key(tx,crate_type_id),
  foreign key(sale_id,crate_type_id) references private.checkout_bare_crate_lines(sale_id,crate_type_id)
);
alter table private.checkout_bare_crate_receipts enable row level security;
alter table private.checkout_bare_crate_lines enable row level security;
alter table private.checkout_bare_crate_attempts enable row level security;
revoke all on private.checkout_bare_crate_receipts,private.checkout_bare_crate_lines,
  private.checkout_bare_crate_attempts from public,anon,authenticated,service_role;

create function private.checkout_bare_crate_selection(p_selection jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare normalized jsonb;
begin
  if jsonb_typeof(p_selection) is distinct from 'array' then
    raise exception 'Select exact outgoing empty crates.' using errcode='22023';
  end if;
  if jsonb_array_length(p_selection) not between 1 and 30 or exists(
    select from jsonb_array_elements(p_selection) x
    where jsonb_typeof(x) is distinct from 'object'
      or not (x ?& array['crateTypeId','pocketCount','family','quantity','observedAvailable'])
      or x-array['crateTypeId','pocketCount','family','quantity','observedAvailable'] <> '{}'::jsonb
      or coalesce(x->>'crateTypeId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(x->'pocketCount') is distinct from 'number' or coalesce(x->>'pocketCount','') !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(x->'family') is distinct from 'string'
      or length(btrim(coalesce(x->>'family',''))) not between 1 and 80
      or jsonb_typeof(x->'quantity') is distinct from 'number' or coalesce(x->>'quantity','') !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(x->'observedAvailable') is distinct from 'number'
      or coalesce(x->>'observedAvailable','') !~ '^[1-9][0-9]{0,9}$')
  then raise exception 'Review the outgoing crate details.' using errcode='22023'; end if;
  if exists(select from jsonb_array_elements(p_selection) x
      where (x->>'pocketCount')::int>120 or (x->>'quantity')::int>100
         or (x->>'observedAvailable')::bigint>2147483647
         or (x->>'quantity')::int>(x->>'observedAvailable')::bigint)
    or exists(select from jsonb_array_elements(p_selection) x
      group by (x->>'crateTypeId')::uuid having count(*)<>1)
  then raise exception 'Outgoing crate quantities or types are invalid.' using errcode='22023'; end if;
  select jsonb_agg(x||jsonb_build_object('crateTypeId',(x->>'crateTypeId')::uuid)
    order by (x->>'crateTypeId')::uuid) into normalized from jsonb_array_elements(p_selection) x;
  return normalized;
end $$;

-- Disposable candidate: ordinary payments use the actual saved payment method
-- and paid total, never synthetic split tenders. The original split evidence
-- remains exact. No new payment, stock, or authorization is produced here.
create function private.checkout_bare_crate_paid_terms(p_payload jsonb,p_paid integer)
returns jsonb language sql immutable set search_path='' as $$
  select case
    when p_payload ? 'splitTenders' then p_payload->'splitTenders'
    when p_paid=0 and p_payload->>'paymentMethod'='not_recorded' then '[]'::jsonb
    when p_paid>0 and p_payload->>'paymentMethod' in ('cash','transfer','pos')
      then jsonb_build_array(jsonb_build_object('method',p_payload->>'paymentMethod','amount',p_paid))
    else null end;
$$;
revoke all on function private.checkout_bare_crate_paid_terms(jsonb,integer) from public,anon,authenticated,service_role;

-- The future exact guard may call this predicate only for permitted unchanged
-- identities. No global inventory write privilege or session switch.
create function private.is_exact_checkout_bare_crate_delta(
  p_relation text,p_depot uuid,p_customer uuid,p_crate_type uuid,p_before integer,p_after integer
) returns boolean language sql volatile set search_path = '' as $$
  select exists(
    select from private.checkout_bare_crate_attempts a
    join private.checkout_bare_crate_lines l on l.sale_id=a.sale_id and l.crate_type_id=a.crate_type_id
    join private.checkout_bare_crate_receipts b on b.sale_id=l.sale_id
    join public.sales s on s.id=b.sale_id and s.business_id=b.business_id
      and s.customer_id=b.customer_id and s.request_id=b.request_id and s.receipt_status='valid'
    join public.crate_types c on c.id=l.crate_type_id and c.business_id=b.business_id and not c.is_legacy
    where a.tx=pg_catalog.txid_current() and b.business_id=p_depot and a.crate_type_id=p_crate_type
      and b.actor_id=auth.uid() and private.business_sale_write_allowed(p_depot,auth.uid())
      and private.checkout_bare_crate_paid_terms(s.request_payload,s.paid_amount)=b.tenders
      and coalesce(s.request_payload->>'emptySettlement'='owe-this-sale',false)=b.owes_empties
      and b.selection @> jsonb_build_array(jsonb_build_object('crateTypeId',c.id,'family',c.empty_family,
          'pocketCount',c.pocket_count,'observedAvailable',l.stock_reviewed,'quantity',l.quantity))
      and ((p_relation='empty_crate_stock' and p_customer is null
        and p_before=l.stock_before and p_after=l.stock_after)
        or (p_relation='crate_obligations' and p_customer=b.customer_id
        and p_before=l.owed_before and p_after=l.owed_after))
  );
$$;

create function private.checkout_bare_crate_receipt_complete(p_sale_id uuid,p_selection jsonb)
returns boolean language sql stable set search_path = '' as $$
  select count(*)=jsonb_array_length(p_selection) and count(*)>0
    and count(*) filter(where p_selection @> jsonb_build_array(jsonb_build_object(
      'crateTypeId',crate_type_id,'quantity',quantity,'observedAvailable',stock_reviewed)))=count(*)
  from private.checkout_bare_crate_lines where sale_id=p_sale_id;
$$;

create function private.save_checkout_with_bare_crates_test_only(
  p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
  p_paid numeric,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
  p_tenders jsonb,p_selection jsonb,p_owes_empties boolean,p_ordinary_method text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid:=auth.uid(); selection jsonb; existing private.checkout_bare_crate_receipts%rowtype;
  result jsonb; saved_id uuid; normalized_tenders jsonb;
  entry jsonb; crate_id uuid; crate_name text; crate_count integer;
  before_stock integer; before_owed integer; input_stock integer; posted_return bigint;
begin
  if actor is null or p_business_id is null or p_request_id is null or p_customer_id is null
    or p_owes_empties is null or private.business_sale_write_allowed(p_business_id,actor) is not true
  then raise exception 'Checkout is not available for this owner.' using errcode='42501'; end if;
  selection:=private.checkout_bare_crate_selection(p_selection);
  if jsonb_typeof(p_returned_crates) is distinct from 'array' then
    raise exception 'Review the returned crates.' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
  select * into existing from private.checkout_bare_crate_receipts
    where business_id=p_business_id and request_id=p_request_id;
  if existing.sale_id is not null then
    if (existing.customer_id,existing.selection,existing.owes_empties)
      is distinct from (p_customer_id,selection,p_owes_empties)
    then raise exception 'This request already has different crate details.' using errcode='40001'; end if;
  elsif exists(select from public.sales where business_id=p_business_id and request_id=p_request_id)
  then raise exception 'A saved sale cannot have crates added later.' using errcode='40001'; end if;

  if p_ordinary_method is null then
    if p_owes_empties then
      result:=public.save_business_split_sale_with_empties_owed(
        p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,p_returned_crates,p_returned_bottles,p_tenders);
    else
      result:=public.save_business_split_sale(
        p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,p_returned_crates,p_returned_bottles,p_tenders,null,null,null);
    end if;
  else
    -- Initial ordinary carry-crate scope is named customers without a required
    -- deposit. This does not override deposit rules or combine old-debt payments.
    perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id
      and c.empties_deposit_required is false for share;
    if not found then raise exception 'Carry crates with a required deposit need separate review.' using errcode='22023'; end if;
    if jsonb_typeof(p_lines) is distinct from 'array' or not exists (
      select from jsonb_array_elements(p_lines) line
      where coalesce(line#>>'{quantity,bottles}','0') ~ '^[1-9][0-9]*$'
        or coalesce(line#>>'{quantity,fraction}','0') ~ '^[123]$'
        or coalesce(line#>>'{quantity,eighths}','0') ~ '^[1357]$'
    ) then raise exception 'Review extra carry crates after changing the drinks to whole crates.' using errcode='22023'; end if;
    if p_tenders is not null or p_paid is null or p_paid<0
      or (p_paid=0 and p_ordinary_method<>'not_recorded')
      or (p_paid>0 and p_ordinary_method not in ('cash','transfer','pos'))
    then raise exception 'Review the actual payment.' using errcode='22023'; end if;
    if p_owes_empties then
      result:=public.save_business_sale_with_empties_owed(
        p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_ordinary_method,p_lines,p_returned_crates,p_returned_bottles);
    else
      result:=public.save_business_sale_v2(
        p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_ordinary_method,p_lines,p_returned_crates,p_returned_bottles);
    end if;
  end if;
  saved_id:=(result->>'id')::uuid;
  select private.checkout_bare_crate_paid_terms(s.request_payload,s.paid_amount)
    into normalized_tenders from public.sales s
    where s.id=saved_id and s.business_id=p_business_id
      and s.request_id=p_request_id and s.customer_id=p_customer_id and s.receipt_status='valid'
      and s.paid_amount=p_paid
      and coalesce(s.request_payload->>'emptySettlement'='owe-this-sale',false)=p_owes_empties
      and ((p_ordinary_method is null and s.total_amount=p_paid
        and s.request_payload->'splitTenders'=result->'tenders')
        or (p_ordinary_method is not null and not (s.request_payload ? 'splitTenders')
          and s.request_payload->>'paymentMethod'=p_ordinary_method));
  if saved_id is null or jsonb_typeof(normalized_tenders) is distinct from 'array'
  then raise exception 'The sale receipt could not be verified.' using errcode='40001'; end if;
  if existing.sale_id is not null then
    if existing.sale_id<>saved_id or existing.tenders is distinct from normalized_tenders
      or private.checkout_bare_crate_receipt_complete(saved_id,selection) is not true
    then raise exception 'The crate receipt could not be verified.' using errcode='40001'; end if;
    return result||jsonb_build_object('extraEmptyCrates',selection,'tenders',normalized_tenders);
  end if;

  insert into private.checkout_bare_crate_receipts
    values(saved_id,p_business_id,p_request_id,p_customer_id,actor,selection,normalized_tenders,p_owes_empties);
  for entry in select value from jsonb_array_elements(selection) loop
    crate_id:=(entry->>'crateTypeId')::uuid;
    crate_count:=(entry->>'quantity')::integer;
    input_stock:=(entry->>'observedAvailable')::integer;
    select c.name into crate_name from public.crate_types c where c.id=crate_id and c.business_id=p_business_id
      and not c.is_legacy and c.pocket_count=(entry->>'pocketCount')::integer and c.empty_family=entry->>'family'
      for share;
    if not found then raise exception 'The selected empty crate type changed.' using errcode='40001'; end if;
    select e.quantity into before_stock from public.empty_crate_stock e
      where e.business_id=p_business_id and e.crate_type_id=crate_id for update;
    -- Ordinary returns have already been applied by the native writer under
    -- its stock locks. Count only this exact saved return, less held crates.
    -- We still require enough reviewed pre-sale stock for the separate issue.
    select coalesce((select sum(r.quantity) from public.sale_empty_crate_returns r
      where r.sale_id=saved_id and r.business_id=p_business_id and r.crate_type_id=crate_id),0)
      - coalesce((select sum(h.quantity) from public.sale_empty_decisions h
      where h.sale_id=saved_id and h.business_id=p_business_id and h.kind='crate'
        and h.decision='hold' and h.returned_type=crate_id::text),0)
      into posted_return;
    if posted_return<0 or before_stock::bigint is distinct from input_stock::bigint+posted_return then
      raise exception 'Empty crate stock changed. Review the sale again.' using errcode='40001';
    end if;
    select o.quantity into before_owed from public.crate_obligations o
      where o.business_id=p_business_id and o.customer_id=p_customer_id and o.crate_type_id=crate_id for update;
    if coalesce(before_owed,0)::bigint+crate_count>2147483647 then
      raise exception 'This customer crate balance cannot increase.' using errcode='22023';
    end if;
    insert into private.checkout_bare_crate_lines
      values(saved_id,crate_id,crate_count,input_stock,posted_return,before_stock,before_stock-crate_count,
        coalesce(before_owed,0),coalesce(before_owed,0)+crate_count);
    insert into private.checkout_bare_crate_attempts values(pg_catalog.txid_current(),saved_id,crate_id);
    update public.empty_crate_stock set quantity=quantity-crate_count
      where business_id=p_business_id and crate_type_id=crate_id and quantity=before_stock;
    if not found then raise exception 'Empty crate stock changed.' using errcode='40001'; end if;
    if before_owed is null then
      insert into public.crate_obligations(customer_id,crate_type_id,crate_type,quantity,business_id)
        values(p_customer_id,crate_id,crate_name,crate_count,p_business_id);
    else
      update public.crate_obligations set quantity=quantity+crate_count
        where business_id=p_business_id and customer_id=p_customer_id and crate_type_id=crate_id and quantity=before_owed;
      if not found then raise exception 'Customer crate balance changed.' using errcode='40001'; end if;
    end if;
    delete from private.checkout_bare_crate_attempts where tx=pg_catalog.txid_current() and crate_type_id=crate_id;
  end loop;
  return result||jsonb_build_object('extraEmptyCrates',selection,'tenders',normalized_tenders);
end $$;
-- Original split signature remains unchanged. The ordinary writer is a private
-- disposable-only seam and has no added public grant or deployment path.
create function private.save_checkout_split_with_bare_crates(
  p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
  p_paid numeric,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
  p_tenders jsonb,p_selection jsonb,p_owes_empties boolean
) returns jsonb language sql volatile security definer set search_path='' as $$
  select private.save_checkout_with_bare_crates_test_only(p_business_id,p_request_id,p_customer_id,p_business_date,
    p_paid,p_lines,p_returned_crates,p_returned_bottles,p_tenders,p_selection,p_owes_empties,null)
$$;
revoke all on function private.save_checkout_with_bare_crates_test_only(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean,text)
  from public,anon,authenticated,service_role;
-- Read-only recovery delegates authorization and lost-reply lookup to the
-- normal sale reader, then requires the complete matching bare-crate receipt.
create function private.check_checkout_split_with_bare_crates(p_business_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare state jsonb; receipt private.checkout_bare_crate_receipts%rowtype;
begin
  -- Recovery is read-only. Reuse the ordinary authorized receipt reader,
  -- which locks active owner membership and supports retrieval while paused.
  -- An unauthorized request still has no receipt or details.
  begin
    state:=public.check_business_sale_request(p_business_id,p_request_id,false);
  exception when insufficient_privilege then
    return jsonb_build_object('status','unknown');
  end;
  if state->>'status' is distinct from 'saved' then
    return jsonb_build_object('status','unknown');
  end if;
  select b.* into receipt from private.checkout_bare_crate_receipts b
  join public.sales s on s.id=b.sale_id and s.business_id=b.business_id
    and s.customer_id=b.customer_id and s.request_id=b.request_id and s.receipt_status='valid'
  where b.business_id=p_business_id and b.request_id=p_request_id
    and b.sale_id=(state->>'saleId')::uuid
    and private.checkout_bare_crate_paid_terms(s.request_payload,s.paid_amount)=b.tenders
    and coalesce(s.request_payload->>'emptySettlement'='owe-this-sale',false)=b.owes_empties;
  if not found or private.checkout_bare_crate_receipt_complete(receipt.sale_id,receipt.selection) is not true then
    if exists(select from private.checkout_bare_crate_receipts b
      where b.business_id=p_business_id and b.request_id=p_request_id
       and b.sale_id=(state->>'saleId')::uuid) then
      return jsonb_build_object('status','unavailable','saleId',state->>'saleId');
    end if;
    return jsonb_build_object('status','unknown');
  end if;
  return jsonb_build_object('status','saved','saleId',receipt.sale_id,
    'extraEmptyCrates',receipt.selection,'tenders',receipt.tenders);
end $$;

revoke all on function private.checkout_bare_crate_selection(jsonb),
 private.checkout_bare_crate_receipt_complete(uuid,jsonb),
 private.check_checkout_split_with_bare_crates(uuid,uuid),
 private.is_exact_checkout_bare_crate_delta(text,uuid,uuid,uuid,integer,integer),
 private.save_checkout_split_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)
 from public,anon,authenticated,service_role;
commit;
