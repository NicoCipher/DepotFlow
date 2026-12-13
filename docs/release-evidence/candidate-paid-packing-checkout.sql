-- Candidate only. Records an owner-confirmed crate-only payment with a new
-- named drinks sale, without changing drink revenue or the normal deposit lane.
-- Existing ordinary bottle/crate deposits may coexist in their own ledger.
-- Split drink tenders and previous-balance payments use the existing writers.
-- No external payment, public checkout grants, refunds or activation.
begin;
create table private.packing_deposit_receipts (
  business_id uuid not null,
  request_id uuid not null,
  sale_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null references auth.users(id),
  selection jsonb not null check(jsonb_typeof(selection)='array'),
  rate_revision bigint not null,
  amount integer not null check(amount>0),
  method text not null check(method in ('cash','transfer','pos')),
  primary key (business_id,request_id),
  unique (business_id,sale_id),
  foreign key (business_id,sale_id) references public.sales(business_id,id),
  foreign key (business_id,customer_id) references public.customers(business_id,id),
  foreign key (business_id,rate_revision) references private.depot_deposit_term_revisions(business_id,revision)
);
alter table private.packing_deposit_receipts enable row level security;
revoke all on private.packing_deposit_receipts from public,anon,authenticated,service_role;

-- Candidate-only packing receipts use the immutable ordinary deposit
-- ledger, not today's rate or the carry-crate deposit's terms.
create function private.with_packing_ordinary_deposit_proof(
 p_business uuid,p_request uuid,p_sale uuid,p_receipt jsonb
) returns jsonb language plpgsql stable set search_path=''
as $ordinary_proof$
declare v_deposit private.sale_deposit_liabilities%rowtype;
begin
 select * into v_deposit from private.sale_deposit_liabilities
 where (business_id,request_id,sale_id)=(p_business,p_request,p_sale);
 if not found then
  if coalesce(p_receipt->'deposit','null'::jsonb) is distinct from 'null'::jsonb then
   raise exception 'Ordinary deposit proof does not match the saved sale' using errcode='23514'; end if;
  return p_receipt;
 end if;
 if v_deposit.actor_id is distinct from auth.uid()
  or (p_receipt->'deposit'->>'amount',p_receipt->'deposit'->>'method')
   is distinct from (v_deposit.amount::text,v_deposit.payment_method)
 then raise exception 'Ordinary deposit proof does not match the saved sale' using errcode='23514'; end if;
 return p_receipt || pg_catalog.jsonb_build_object('deposit',pg_catalog.jsonb_build_object(
   'amount',v_deposit.amount,'method',v_deposit.payment_method,'termsRevision',v_deposit.terms_revision));
end;
$ordinary_proof$;
revoke all on function private.with_packing_ordinary_deposit_proof(uuid,uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;

create function private.save_named_sale_with_paid_packing(
  p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
  p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_packing jsonb,
  p_revision bigint,p_received integer,p_deposit_method text,
  p_empties_revision bigint default null,p_empties_received integer default null,
  p_empties_method text default null,p_tenders jsonb default null,
  p_opening_balance integer default null,p_paid_old integer default null,p_old_method text default null
) returns jsonb language plpgsql volatile set search_path = ''
as $paid_packing$
declare
  v_actor uuid := auth.uid();
  v_selection jsonb;
  v_quote jsonb;
  v_result jsonb;
  v_saved private.packing_deposit_receipts%rowtype;
  v_sale uuid;
  v_line jsonb;
  v_uncrated bigint;
  v_ordinary_deposit boolean;
  v_old_payment boolean;
begin
  if v_actor is null or not exists(
    select 1 from private.business_memberships m where m.business_id=p_business and m.user_id=v_actor
      and m.status='active' and m.member_kind='owner'
  ) then raise exception 'Packing checkout unavailable' using errcode='42501'; end if;
  if p_request is null or p_customer is null or p_revision is null or p_revision<1
    or p_received is null or p_received<1 or p_deposit_method is null
    or p_deposit_method not in ('cash','transfer','pos')
  then raise exception 'Check packing deposit payment' using errcode='22023'; end if;
  v_ordinary_deposit := p_empties_revision is not null or p_empties_received is not null
    or p_empties_method is not null;
  if v_ordinary_deposit and (p_empties_revision is null or p_empties_revision<1
      or p_empties_received is null or p_empties_received<1
      or p_empties_method is null or p_empties_method not in ('cash','transfer','pos')) then
    raise exception 'Review the separate empties deposit' using errcode='22023';
  end if;
  v_old_payment := p_opening_balance is not null or p_paid_old is not null or p_old_method is not null;
  if p_method is null or (p_method='mixed') is distinct from (p_tenders is not null)
    or (v_old_payment and (p_opening_balance is null or p_paid_old is null or p_old_method is null))
  then raise exception 'Review the drinks and previous-balance payments' using errcode='22023'; end if;
  v_selection := private.canonical_packing_selection(p_packing);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||':'||p_request::text,0));
  select * into v_saved from private.packing_deposit_receipts where business_id=p_business and request_id=p_request;
  if v_saved.sale_id is not null then
    if (v_saved.actor_id,v_saved.customer_id,v_saved.selection,v_saved.rate_revision,v_saved.amount,v_saved.method)
        is distinct from (v_actor,p_customer,v_selection,p_revision,p_received,p_deposit_method)
    then raise exception 'Packing deposit differs from the saved sale' using errcode='40001'; end if;
  elsif exists(select 1 from public.sales where business_id=p_business and request_id=p_request)
  then raise exception 'Cannot add a deposit to a posted sale' using errcode='22023'; end if;

  -- The canonical underlying writer checks the named sale, exact totals,
  -- authorization, stock and ordinary deposit. It also checks the original
  -- request and ordinary receipt on replay. No duplicate debt/tender writer.
  if v_old_payment then
    v_result := public.save_business_sale_with_previous_balance(p_business,p_request,p_customer,p_date,p_paid,p_method,
      p_lines,p_returned_crates,p_returned_bottles,p_opening_balance,p_paid_old,p_old_method,p_tenders,
      p_empties_revision,p_empties_received,p_empties_method);
  elsif p_tenders is not null then
    v_result := public.save_business_split_sale(p_business,p_request,p_customer,p_date,p_paid,
      p_lines,p_returned_crates,p_returned_bottles,p_tenders,p_empties_revision,p_empties_received,p_empties_method);
  elsif v_ordinary_deposit then
    v_result := public.save_business_sale_with_deposit(p_business,p_request,p_customer,p_date,p_paid,p_method,
      p_lines,p_returned_crates,p_returned_bottles,p_empties_revision,p_empties_received,p_empties_method);
  else
    v_result := public.save_business_sale_v2(p_business,p_request,p_customer,p_date,p_paid,p_method,
      p_lines,p_returned_crates,p_returned_bottles);
  end if;
  v_result:=private.with_packing_ordinary_deposit_proof(p_business,p_request,(v_result->>'id')::uuid,v_result);
  if v_saved.sale_id is not null then
    if (v_result->>'id')::uuid is distinct from v_saved.sale_id
    then raise exception 'Packing receipt changed' using errcode='23514'; end if;
    return v_result || jsonb_build_object('packing',private.packing_crates_for_receipt(p_business,v_saved.sale_id),
      'packingDeposit',jsonb_build_object('amount',v_saved.amount,'method',v_saved.method,'termsRevision',v_saved.rate_revision));
  end if;
  v_sale := (v_result->>'id')::uuid;
  perform 1 from public.sales where business_id=p_business and id=v_sale and request_id=p_request and customer_id=p_customer;
  if not found then raise exception 'Packing sale receipt unavailable' using errcode='23514'; end if;
  v_quote := private.resolve_packing_deposit_quote(p_business,p_revision,v_selection);
  if (v_quote->>'amount')::integer is distinct from p_received
    then raise exception 'Packing deposit received does not match the quote' using errcode='22023'; end if;

  select coalesce(sum(greatest(total_bottles::bigint - whole_crates::bigint * bottles_per_crate,0)),0)
    into v_uncrated from public.sale_items where business_id=p_business and sale_id=v_sale;
  if (select sum((x->>'quantity')::integer) from jsonb_array_elements(v_selection) x) > v_uncrated
    then raise exception 'Choose packing crates only for uncrated drinks' using errcode='22023'; end if;
  for v_line in select value from jsonb_array_elements(v_quote->'crates') loop
    perform private.issue_packing_crate(p_business,v_sale,p_customer,(v_line->>'crateTypeId')::uuid,
      (v_line->>'quantity')::integer,(v_line->>'unitAmount')::integer);
  end loop;
  insert into private.packing_deposit_receipts(business_id,request_id,sale_id,customer_id,actor_id,
    selection,rate_revision,amount,method)
  values(p_business,p_request,v_sale,p_customer,v_actor,v_selection,p_revision,p_received,p_deposit_method);
  return v_result || jsonb_build_object('packing',private.packing_crates_for_receipt(p_business,v_sale),
    'packingDeposit',jsonb_build_object('amount',p_received,'method',p_deposit_method,'termsRevision',p_revision));
end;
$paid_packing$;
revoke all on function private.save_named_sale_with_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)
 from public,anon,authenticated,service_role;
commit;
