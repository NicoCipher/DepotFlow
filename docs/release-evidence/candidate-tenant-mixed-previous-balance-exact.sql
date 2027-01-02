-- Disposable design candidate for #136. Pins are from the existing
-- scoped exact-v5 and composed deposit checkout replay, NOT production. Do not install on hosted data.
-- Preserve the same payment/sale gates and immutable tender ledger.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table private.tenant_checkout_previous_balance_attempts
  add column customer_id uuid,
  add column business_date date,
  add column full_tenders jsonb,
  drop constraint tenant_checkout_previous_balance_attempts_method_check,
  add constraint tenant_checkout_previous_balance_attempts_method_check check (
    (full_tenders is null and method in ('cash','transfer','pos'))
    or (full_tenders is not null and method='mixed' and customer_id is not null
        and business_date is not null and jsonb_typeof(full_tenders)='array')
  );

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 p text:=pg_get_functiondef('public.record_business_customer_payment(uuid,uuid,uuid,numeric,date,text)'::regprocedure);
 l text:=pg_get_functiondef('private.assert_sale_tender_complete()'::regprocedure);
 payload_anchor text:=$a$      'opening',v_previous.opening,'amount',v_previous.amount,'method',v_previous.method));$a$;
 receipt_anchor text:=$a$      'debtPaymentReference',v_payment->>'receiptNumber','oldDebtMethod',v_previous.method);$a$;
 legs_anchor text:=$a$  if v_split.transaction_id is not null then
    insert into public.sale_tender_legs(sale_id,method,sale_amount,old_debt_amount,old_debt_payment_id)$a$;
 method_anchor text:=$a$     or p_method not in ('cash','transfer','pos') or p_method is null then$a$;
 ledger_anchor text:=$a$  if v_sale.payment_method <> 'mixed' then$a$;
 anchor text;
begin
 if md5(w) not in ('d464b1ad862dac27ac0b6e28c6b79241','43e607c31ea8722fe46857940dd2def6')
  or md5(p)<>'9cc1c2013a66885c43d5ab95e61b76fa'
  or md5(l)<>'de456c6cc010682e7ae70d83eb4840ad'
 then raise exception 'Disposable checkout definitions changed; review mixed previous-balance candidate'; end if;
 foreach anchor in array array[payload_anchor,receipt_anchor,legs_anchor] loop
  if (length(w)-length(replace(w,anchor,'')))/length(anchor)<>1
  then raise exception 'Expected mixed old-debt sale anchor missing'; end if;
 end loop;
 if (length(p)-length(replace(p,method_anchor,'')))/length(method_anchor)<>1
  or (length(l)-length(replace(l,ledger_anchor,'')))/length(ledger_anchor)<>1
 then raise exception 'Expected mixed old-debt payment or ledger anchor missing'; end if;
 -- Only the exact private checkout context may use a mixed aggregate payment.
 -- Direct Customers payment callers cannot forge a context or choose mixed.
 p:=replace(p,method_anchor,$b$     or p_method is null or (p_method not in ('cash','transfer','pos')
      and not (p_method='mixed' and exists (
        select from private.tenant_checkout_previous_balance_attempts a
        where a.tx=txid_current() and a.business_id=p_business_id and a.actor_id=v_actor
         and a.customer_id=p_customer_id and a.business_date=p_business_date
         and a.amount=p_amount and a.method='mixed' and a.full_tenders is not null
         and md5('depotflow:tenant-checkout-previous-balance:'||a.request_id::text)::uuid=p_request_id
      ))) then$b$);
 execute p;
 w:=replace(w,payload_anchor,payload_anchor||$b$
    if v_previous.full_tenders is not null then
      if v_previous.customer_id is distinct from p_customer_id or v_previous.business_date is distinct from p_business_date
      then raise exception 'Reviewed mixed previous balance does not match this sale' using errcode='22023'; end if;
      v_payload:=v_payload||jsonb_build_object('previousBalanceTendersV1',v_previous.full_tenders);
    end if;$b$);
 w:=replace(w,receipt_anchor,receipt_anchor||$b$
    if v_previous.full_tenders is not null then
      v_account:=v_account||jsonb_build_object('oldDebtTenders',(
        select jsonb_agg(jsonb_build_object('method',t->>'method','amount',(t->>'oldDebtAmount')::integer) order by t->>'method')
        from jsonb_array_elements(v_previous.full_tenders) t where (t->>'oldDebtAmount')::integer>0
      ));
    end if;$b$);
 w:=replace(w,legs_anchor,$b$  if v_previous.full_tenders is not null then
    insert into public.sale_tender_legs(sale_id,method,sale_amount,old_debt_amount,old_debt_payment_id)
      select v_id,x->>'method',(x->>'saleAmount')::integer,(x->>'oldDebtAmount')::integer,
       case when (x->>'oldDebtAmount')::integer>0 then (v_payment->>'paymentId')::uuid else null end
      from jsonb_array_elements(v_previous.full_tenders) x;
  els$b$||substring(legs_anchor from 3));
 execute w;
 -- Verify frozen full allocation BEFORE the original mixed-sale-only rule,
 -- because a single/unpaid drink sale may have a separate mixed old payment.
 l:=replace(l,ledger_anchor,$b$  if exists(select from public.sales s where s.id=v_sale_id and s.request_payload ? 'previousBalanceTendersV1') then
    if not exists(select from private.businesses b where b.id=v_sale.business_id and b.legacy_singleton is null)
     or v_count not between 2 and 3 or v_old_method_count<2
     or v_paid_sale<>v_sale.paid_amount or v_paid_old<=0 or v_paid_old+v_paid_sale>2147483647
     or v_sale.account_receipt is null
     or v_sale.account_receipt->>'oldDebtMethod' is distinct from 'mixed'
     or v_sale.account_receipt->>'paidOld' is distinct from v_paid_old::text
     or v_sale.account_receipt->>'paidSale' is distinct from v_paid_sale::text
     or v_sale.payment_method is distinct from (
       select case when count(*) filter(where sale_amount>0)=0 then 'not_recorded'
                   when count(*) filter(where sale_amount>0)=1 then min(method) filter(where sale_amount>0)
                   else 'mixed' end from public.sale_tender_legs where sale_id=v_sale_id)
     or (select jsonb_agg(jsonb_build_object('method',method,'saleAmount',sale_amount,'oldDebtAmount',old_debt_amount) order by method)
        from public.sale_tender_legs where sale_id=v_sale_id)
       is distinct from (select request_payload->'previousBalanceTendersV1' from public.sales where id=v_sale_id)
     or (select jsonb_agg(jsonb_build_object('method',method,'amount',old_debt_amount) order by method)
        from public.sale_tender_legs where sale_id=v_sale_id and old_debt_amount>0)
       is distinct from v_sale.account_receipt->'oldDebtTenders'
     or not exists(
      select from public.sales s join public.customer_payments cp on cp.business_id=s.business_id
       and cp.customer_id=s.customer_id and cp.business_date=s.business_date
       and cp.request_id=md5('depotflow:tenant-checkout-previous-balance:'||s.request_id::text)::uuid
       and cp.receipt_number=s.account_receipt->>'debtPaymentReference' and cp.method='mixed' and cp.amount=v_paid_old
       and cp.owed_after=(s.account_receipt->>'bd')::bigint-v_paid_old
       where s.id=v_sale_id and s.account_receipt->>'saleTotal'=s.total_amount::text
       and s.account_receipt->>'collected'=(v_paid_sale+v_paid_old)::text
       and s.account_receipt->>'cd'=((s.account_receipt->>'bd')::bigint+s.total_amount-v_paid_sale-v_paid_old)::text
       and not exists(select from public.sale_tender_legs t where t.sale_id=s.id and t.old_debt_amount>0
        and t.old_debt_payment_id is distinct from cp.id))
    then raise exception 'Mixed previous-balance tender does not match saved payment and sale' using errcode='22023'; end if;
    return null;
  end if;
$b$||ledger_anchor);
 execute l;
end $install$;

create function public.save_business_sale_with_mixed_previous_balance(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_opening integer,p_old_amount integer,p_full_tenders jsonb,
 p_deposit_revision bigint default null,p_deposit_received integer default null,p_deposit_method text default null,p_deposit_agreement jsonb default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $mixed$
declare actor uuid:=auth.uid(); normalized jsonb; drinks jsonb; old_tenders jsonb; sale_paid bigint; old_paid bigint;
 today_method text; reply jsonb; snapshot jsonb; saved_tenders jsonb; has_deposit boolean;
begin
 if p_business_id is null or p_request_id is null or p_customer_id is null or actor is null
 then raise exception 'Owner only' using errcode='42501'; end if;
 if p_opening is null or p_old_amount is null or p_old_amount<=0 or p_old_amount>p_opening
  or p_paid is null or p_paid='NaN'::numeric or p_paid<0 or p_paid<>trunc(p_paid)
  or p_paid+p_old_amount>2147483647 or jsonb_typeof(p_full_tenders) is distinct from 'array'
 then raise exception 'Check the reviewed previous-balance payments' using errcode='22023'; end if;
 if jsonb_array_length(p_full_tenders) not between 2 and 3 or exists(
  select from jsonb_array_elements(p_full_tenders) x where jsonb_typeof(x) is distinct from 'object'
  or not (x ?& array['method','saleAmount','oldDebtAmount']) or x-array['method','saleAmount','oldDebtAmount']<>'{}'::jsonb
  or coalesce(x->>'method','') not in ('cash','transfer','pos')
  or jsonb_typeof(x->'saleAmount') is distinct from 'number' or jsonb_typeof(x->'oldDebtAmount') is distinct from 'number'
  or coalesce(x->>'saleAmount','') !~ '^(0|[1-9][0-9]{0,9})$'
  or coalesce(x->>'oldDebtAmount','') !~ '^(0|[1-9][0-9]{0,9})$'
 ) then raise exception 'Enter two or three valid payment allocations' using errcode='22023'; end if;
 if exists(select from jsonb_array_elements(p_full_tenders) x where
   (x->>'saleAmount')::bigint+(x->>'oldDebtAmount')::bigint not between 1 and 2147483647)
 or exists(select from jsonb_array_elements(p_full_tenders) x group by x->>'method' having count(*)<>1)
 then raise exception 'Each payment method must appear once with a positive total' using errcode='22023'; end if;
 select sum((x->>'saleAmount')::bigint),sum((x->>'oldDebtAmount')::bigint),
  jsonb_agg(x order by x->>'method'),
  jsonb_agg(jsonb_build_object('method',x->>'method','amount',(x->>'saleAmount')::integer) order by x->>'method')
   filter(where (x->>'saleAmount')::bigint>0),
  jsonb_agg(jsonb_build_object('method',x->>'method','amount',(x->>'oldDebtAmount')::integer) order by x->>'method')
   filter(where (x->>'oldDebtAmount')::bigint>0)
 into sale_paid,old_paid,normalized,drinks,old_tenders from jsonb_array_elements(p_full_tenders) x;
 if sale_paid is distinct from p_paid or old_paid is distinct from p_old_amount::bigint
  or coalesce(jsonb_array_length(old_tenders),0)<2
 then raise exception 'Payment allocations must match the drinks and previous balance' using errcode='22023'; end if;
 today_method:=case coalesce(jsonb_array_length(drinks),0) when 0 then 'not_recorded'
  when 1 then drinks->0->>'method' else 'mixed' end;
 has_deposit:=p_deposit_revision is not null or p_deposit_received is not null or p_deposit_method is not null;
 if p_deposit_agreement is not null and not has_deposit
 then raise exception 'Deposit agreement requires a recorded deposit' using errcode='22023'; end if;
 set constraints public.sale_tender_complete_on_leg, public.sale_tender_complete_on_mixed_sale deferred;
 insert into private.tenant_checkout_previous_balance_attempts
  (tx,business_id,request_id,actor_id,opening,amount,method,customer_id,business_date,full_tenders)
  values(txid_current(),p_business_id,p_request_id,actor,p_opening,p_old_amount,'mixed',p_customer_id,p_business_date,normalized);
 if today_method='mixed' and p_deposit_agreement is not null then
  reply:=public.save_business_split_sale(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,
    p_returned_crates,p_returned_bottles,drinks,p_deposit_revision,p_deposit_received,p_deposit_method,p_deposit_agreement);
 elsif today_method='mixed' then
  reply:=public.save_business_split_sale(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,
    p_returned_crates,p_returned_bottles,drinks,p_deposit_revision,p_deposit_received,p_deposit_method);
 elsif has_deposit and p_deposit_agreement is not null then
  reply:=public.save_business_sale_with_deposit(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,today_method,
    p_lines,p_returned_crates,p_returned_bottles,p_deposit_revision,p_deposit_received,p_deposit_method,p_deposit_agreement);
 elsif has_deposit then
  reply:=public.save_business_sale_with_deposit(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,today_method,
    p_lines,p_returned_crates,p_returned_bottles,p_deposit_revision,p_deposit_received,p_deposit_method);
 else
  reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,today_method,
    p_lines,p_returned_crates,p_returned_bottles);
 end if;
 set constraints public.sale_tender_complete_on_leg, public.sale_tender_complete_on_mixed_sale immediate;
 select s.account_receipt into strict snapshot from public.sales s where s.business_id=p_business_id
  and s.id=(reply->>'id')::uuid and s.request_id=p_request_id and s.request_payload->'previousBalanceTendersV1'=normalized;
 if snapshot is null or snapshot->>'bd' is distinct from p_opening::text
  or snapshot->>'paidOld' is distinct from p_old_amount::text or snapshot->>'oldDebtMethod' is distinct from 'mixed'
  or snapshot->'oldDebtTenders' is distinct from old_tenders
 then raise exception 'Saved account receipt does not match reviewed mixed payment' using errcode='23514'; end if;
 select jsonb_agg(jsonb_build_object('method',method,'saleAmount',sale_amount,'oldDebtAmount',old_debt_amount) order by method)
 into saved_tenders from public.sale_tender_legs where sale_id=(reply->>'id')::uuid;
 if saved_tenders is distinct from normalized
 then raise exception 'Saved tender rows differ from the reviewed mixed payment' using errcode='23514'; end if;
 delete from private.tenant_checkout_previous_balance_attempts a where a.tx=txid_current();
 return reply||jsonb_build_object('account',snapshot,'fullTenders',saved_tenders);
exception when serialization_failure then
 -- PostgREST retries SQLSTATE 40001 automatically. Translate only the
 -- existing explicit business conflicts reached by this wrapper, never
 -- a native database serialization error, and never swallow a failure.
 if sqlerrm in (
   'Previous balance changed. Review this sale again.',
   'Customer deposit terms changed. Review the sale again.',
   'Deposit terms changed. Review the sale again.',
   'Deposit crate changed. Review the affected crate.',
   'The recorded deposit differs from this retry',
   'This request does not match its saved deposit',
   'Previous-balance payment could not be matched to this checkout',
   'Optional deposit receipt was not recorded'
 ) then
   raise exception using errcode='PT409',message=sqlerrm;
 end if;
 raise;
end $mixed$;

revoke all on function public.save_business_sale_with_mixed_previous_balance(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,integer,integer,jsonb,bigint,integer,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_sale_with_mixed_previous_balance(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,integer,integer,jsonb,bigint,integer,text,jsonb)
 to authenticated;
-- Compatibility signal only; no new gate or owner setup. The same scope
-- and operational access must be available for both existing writers.
create function public.can_use_checkout_mixed_previous_balance(p_business_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $available$
begin
 return public.can_record_business_sale(p_business_id)
  and public.can_record_business_customer_payment(p_business_id);
end $available$;
revoke all on function public.can_use_checkout_mixed_previous_balance(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_use_checkout_mixed_previous_balance(uuid) to authenticated;
commit;
