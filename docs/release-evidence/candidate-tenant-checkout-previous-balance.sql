-- Inert checkout-stack candidate. Preserves both existing sales and customer
-- payment gates. All captured amounts are for already-received funds.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.tenant_checkout_previous_balance_attempts (
 tx bigint primary key, business_id uuid not null, request_id uuid not null,
 actor_id uuid not null, opening integer not null check(opening>0),
 amount integer not null check(amount>0 and amount<=opening),
 method text not null check(method in('cash','transfer','pos'))
);
alter table private.tenant_checkout_previous_balance_attempts enable row level security;
revoke all on private.tenant_checkout_previous_balance_attempts from public,anon,authenticated,service_role;

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 ledger text:=pg_get_functiondef('private.assert_sale_tender_complete()'::regprocedure);
 recovery text:=pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure);
 decl text:='  v_split private.tenant_split_sale_attempts%rowtype;';
 request_lock text:=$a$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$a$;
 payload text:='    if v_sale.request_payload is distinct from v_payload then';
 customer_lock text:='  select * into v_customer from public.customers where id=p_customer_id and business_id=p_business_id for update;';
 context_start text:=$a$  perform pg_catalog.set_config('depotflow.business_sale_business_id',p_business_id::text,true);$a$;
 sale_insert text:=$a$  insert into public.sales(business_id,customer_id,total_amount,paid_amount,business_date,request_id,request_payload,payment_method)
    values(p_business_id,p_customer_id,v_total,p_paid::integer,p_business_date,p_request_id,v_payload,p_payment_method) returning id into v_id;$a$;
 tenant_ledger text:='    if v_sale.account_receipt is not null or v_count not between 2 and 3';
 account_recovery text:=$a$'owing',sale.total_amount-sale.paid_amount,'deposit',deposit);$a$;
 anchor text;
begin
 if md5(w)<>'a1ee85c68ceb99fab0b1fcf8c054fe33' or md5(ledger)<>'665c0b3409eaf4d26dd004584b41e139' or md5(recovery)<>'23a5d88ccbe0475d0f95c4093334f0ec' then
  raise exception 'Sale, tender or recovery writer changed; review previous-balance checkout';
 end if;
 foreach anchor in array array[decl,request_lock,payload,customer_lock,context_start,sale_insert] loop
  if (length(w)-length(replace(w,anchor,'')))/length(anchor)<>1 then raise exception 'Expected previous balance checkout anchor missing'; end if;
 end loop;
 if (length(ledger)-length(replace(ledger,tenant_ledger,'')))/length(tenant_ledger)<>1
  or (length(recovery)-length(replace(recovery,account_recovery,'')))/length(account_recovery)<>1
 then raise exception 'Expected prior-balance tender or recovery anchor missing'; end if;

 w:=replace(w,decl,decl||E'\n  v_previous private.tenant_checkout_previous_balance_attempts%rowtype;\n  v_payment_request uuid; v_payment jsonb; v_account jsonb; v_opening integer;');
 w:=replace(w,request_lock,$b$  select * into v_previous from private.tenant_checkout_previous_balance_attempts a
  where a.tx=txid_current() and a.business_id=p_business_id and a.request_id=p_request_id and a.actor_id=auth.uid();
  if v_previous.tx is not null then
    v_payment_request:=md5('depotflow:tenant-checkout-previous-balance:'||p_request_id::text)::uuid;
    v_payload:=v_payload||jsonb_build_object('previousBalance',jsonb_build_object(
      'opening',v_previous.opening,'amount',v_previous.amount,'method',v_previous.method));
  end if;
$b$||request_lock);
 w:=replace(w,payload,$b$    if v_previous.tx is not null and not exists(select from private.business_customer_payment_gate g where g.enabled=true for share)
    then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
$b$||payload);
 w:=replace(w,customer_lock,$b$  if v_previous.tx is not null then
    perform 1 from private.business_customer_payment_gate g where g.enabled=true for share;
    if not found then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||v_payment_request::text,0));
  end if;
$b$||customer_lock);
 w:=replace(w,context_start,$b$  if v_previous.tx is not null then
    select coalesce((select m.amount from public.money_owed m where m.business_id=p_business_id
      and m.customer_id=p_customer_id),0) into v_opening;
    if v_previous.opening is distinct from v_opening then
      raise exception 'Previous balance changed. Review this sale again.' using errcode='40001';
    end if;
    if v_opening::bigint+v_total>2147483647 or v_previous.amount::bigint+p_paid>2147483647 then
      raise exception 'Combined account amount is too large' using errcode='22023';
    end if;
    -- Same scoped payment RPC used by the Customers screen. It records the
    -- payment and reduces older debt before today's sale increases the balance.
    v_payment:=public.record_business_customer_payment(p_business_id,v_payment_request,p_customer_id,
      v_previous.amount,p_business_date,v_previous.method);
    if v_payment->>'savedReplay' is distinct from 'false' or nullif(v_payment->>'receiptNumber','') is null
      or (v_payment->>'owing')::integer is distinct from v_opening-v_previous.amount
    then raise exception 'Previous-balance payment could not be matched to this checkout' using errcode='40001'; end if;
    v_account:=jsonb_build_object('bd',v_opening,'saleTotal',v_total,'paidSale',p_paid::integer,
      'paidOld',v_previous.amount,'collected',p_paid::integer+v_previous.amount,
      'cd',v_opening-v_previous.amount+v_total-p_paid::integer,
      'debtPaymentReference',v_payment->>'receiptNumber','oldDebtMethod',v_previous.method);
  end if;
$b$||context_start);
 w:=replace(w,sale_insert,$b$  insert into public.sales(business_id,customer_id,total_amount,paid_amount,business_date,request_id,request_payload,payment_method,account_receipt)
    values(p_business_id,p_customer_id,v_total,p_paid::integer,p_business_date,p_request_id,v_payload,p_payment_method,v_account) returning id into v_id;$b$);
 execute w;

 -- An account snapshot no longer means that old debt was part of the split
 -- tender. Its payment is a separate receipt, and today's tender legs stay
 -- independently validated against the frozen allocation.
 execute replace(ledger,tenant_ledger,$b$    if (v_sale.account_receipt is not null and not exists(
       select from public.sales s join public.customer_payments p on p.business_id=s.business_id
       and p.customer_id=s.customer_id and p.receipt_number=s.account_receipt->>'debtPaymentReference'
       and p.request_id=md5('depotflow:tenant-checkout-previous-balance:'||s.request_id::text)::uuid
       and p.amount=(s.account_receipt->>'paidOld')::int and p.method=s.account_receipt->>'oldDebtMethod'
       where s.id=v_sale_id and s.account_receipt->>'paidSale'=s.paid_amount::text
       and s.account_receipt->>'saleTotal'=s.total_amount::text))
      or v_count not between 2 and 3$b$);
 execute replace(recovery,account_recovery,$b$'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt);$b$);
end $install$;

-- The capability check takes a row lock. A STABLE RPC would make
-- PostgREST run its POST in a read-only transaction and reject the lock.
create function public.owner_checkout_previous_balance(p_business_id uuid,p_customer_id uuid)
returns integer language plpgsql volatile security definer set search_path='' as $read$
declare opening integer;
begin
 if public.can_record_business_customer_payment(p_business_id) is distinct from true
  or not exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id and c.archived_at is null)
 then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
 select m.amount into opening from public.money_owed m where m.business_id=p_business_id and m.customer_id=p_customer_id;
 return coalesce(opening,0);
end $read$;

create function public.save_business_sale_with_previous_balance(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_payment_method text,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_opening integer,p_old_amount integer,p_old_method text,p_tenders jsonb default null,
 p_deposit_revision bigint default null,p_deposit_received integer default null,p_deposit_method text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare reply jsonb; snapshot jsonb; actor uuid:=auth.uid();
begin
 if p_business_id is null or p_request_id is null or actor is null then
  raise exception 'Owner only' using errcode='42501'; end if;
 if p_opening is null or p_old_amount is null or p_old_amount<=0 or p_old_amount>p_opening
   or coalesce(p_old_method,'') not in('cash','transfer','pos') or p_payment_method is null
   or (p_payment_method='mixed') is distinct from (p_tenders is not null)
 then raise exception 'Check the reviewed previous-balance payment' using errcode='22023'; end if;
 insert into private.tenant_checkout_previous_balance_attempts values(txid_current(),p_business_id,p_request_id,actor,p_opening,p_old_amount,p_old_method);
 if p_tenders is not null then
   reply:=public.save_business_split_sale(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,
    p_returned_crates,p_returned_bottles,p_tenders,p_deposit_revision,p_deposit_received,p_deposit_method);
 elsif p_deposit_received is not null or p_deposit_revision is not null or p_deposit_method is not null then
   reply:=public.save_business_sale_with_deposit(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,
    p_lines,p_returned_crates,p_returned_bottles,p_deposit_revision,p_deposit_received,p_deposit_method);
 else
   reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,p_lines,p_returned_crates,p_returned_bottles);
 end if;
 select s.account_receipt into strict snapshot from public.sales s
  where s.business_id=p_business_id and s.id=(reply->>'id')::uuid and s.request_id=p_request_id;
 if snapshot is null or snapshot->>'paidOld' is distinct from p_old_amount::text
  or snapshot->>'bd' is distinct from p_opening::text or snapshot->>'oldDebtMethod' is distinct from p_old_method
 then raise exception 'Saved account receipt does not match the reviewed payment' using errcode='40001'; end if;
 delete from private.tenant_checkout_previous_balance_attempts a where a.tx=txid_current();
 return reply||jsonb_build_object('account',snapshot);
end $save$;

revoke all on function public.owner_checkout_previous_balance(uuid,uuid),
 public.save_business_sale_with_previous_balance(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_previous_balance(uuid,uuid),
 public.save_business_sale_with_previous_balance(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,jsonb,bigint,integer,text)
 to authenticated;
commit;
