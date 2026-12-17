-- Rollback-only candidate for a named customer's unpaid cash change.
-- Does not adjust earlier customer debt, deposit terms, or crate stock.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.unpaid_sale_change_attempts (
  transaction_id bigint primary key, business_id uuid not null, request_id uuid not null,
  actor_id uuid not null, customer_id uuid not null, received_cash integer not null,
  received_transfer integer not null, amount integer not null
);
create table private.unpaid_sale_change_receipts (
  sale_id uuid primary key references public.sales(id),
  business_id uuid not null, request_id uuid not null, customer_id uuid not null,
  received_cash integer not null check(received_cash>0),
  received_transfer integer not null check(received_transfer>0),
  amount integer not null check(amount>0 and amount<received_cash),
  unique(business_id,request_id)
);
alter table private.unpaid_sale_change_attempts enable row level security;
alter table private.unpaid_sale_change_receipts enable row level security;
revoke all on private.unpaid_sale_change_attempts, private.unpaid_sale_change_receipts
 from public,anon,authenticated,service_role;

do $install$
declare writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 lock_site text:=$a$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$a$;
begin
 if (length(writer)-length(replace(writer,lock_site,'')))/length(lock_site)<>1
 or position('v_sale.request_payload is distinct from v_payload' in writer)=0
 or position('private.owe_empties_for_sale' in writer)=0 then
   raise exception 'Expected scoped sale writer and explicit owed-empties integration';
 end if;
 execute replace(writer,lock_site,$pin$  v_payload:=v_payload||coalesce((
   select jsonb_build_object('unpaidCashChange',jsonb_build_object(
    'receivedCash',a.received_cash,'receivedTransfer',a.received_transfer,'amount',a.amount))
   from private.unpaid_sale_change_attempts a where a.transaction_id=pg_catalog.txid_current()
    and a.business_id=p_business_id and a.request_id=p_request_id
    and a.actor_id=auth.uid() and a.customer_id=p_customer_id
 ),'{}'::jsonb);
$pin$||lock_site);
end $install$;

create function public.save_business_sale_with_unpaid_cash_change(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_sale_paid integer,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_received_cash integer,p_received_transfer integer,p_change_owed integer,p_owe_empties boolean
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare actor uuid:=auth.uid(); attempt bigint:=pg_catalog.txid_current();
 reply jsonb; s public.sales%rowtype; previous private.unpaid_sale_change_receipts%rowtype;
begin
 if actor is null or p_business_id is null or p_customer_id is null or p_request_id is null
 or private.business_sale_write_allowed(p_business_id,actor) is distinct from true
 or private.lock_empties_settlement_checkout_pilot(p_business_id) is distinct from true
 then raise exception 'This depot cannot record unpaid change in checkout.' using errcode='42501'; end if;
 if p_sale_paid is null or p_received_cash is null or p_received_transfer is null
 or p_change_owed is null or p_owe_empties is null
 or p_sale_paid<=0 or p_received_cash<=p_change_owed or p_change_owed<=0 or p_received_transfer<=0
 or p_received_cash::bigint+p_received_transfer>2147483647
 or p_sale_paid::bigint+p_change_owed<>p_received_cash::bigint+p_received_transfer
 then raise exception 'Confirm the cash, transfer and change still owed.' using errcode='22023'; end if;

 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
 select * into previous from private.unpaid_sale_change_receipts
  where business_id=p_business_id and request_id=p_request_id;
 if previous.sale_id is null and exists(select 1 from public.sales
   where business_id=p_business_id and request_id=p_request_id)
 then raise exception 'This saved sale cannot be changed.' using errcode='22023'; end if;
 if previous.sale_id is not null and row(previous.customer_id,previous.received_cash,previous.received_transfer,previous.amount)
  is distinct from row(p_customer_id,p_received_cash,p_received_transfer,p_change_owed)
 then raise exception 'The request already has different change details.' using errcode='22023'; end if;

 insert into private.unpaid_sale_change_attempts values(
  attempt,p_business_id,p_request_id,actor,p_customer_id,p_received_cash,p_received_transfer,p_change_owed);
 if p_owe_empties then
   insert into private.owe_empties_checkout_attempts values(attempt,p_business_id,p_request_id,p_customer_id,actor);
 end if;
 reply:=public.save_business_split_sale(p_business_id,p_request_id,p_customer_id,p_business_date,p_sale_paid,
  p_lines,p_returned_crates,p_returned_bottles,jsonb_build_array(
   jsonb_build_object('method','cash','amount',p_received_cash-p_change_owed),
   jsonb_build_object('method','transfer','amount',p_received_transfer)));
 select * into strict s from public.sales
  where business_id=p_business_id and request_id=p_request_id and id=(reply->>'id')::uuid;
 if s.customer_id is distinct from p_customer_id or s.total_amount is distinct from p_sale_paid
 or s.paid_amount is distinct from p_sale_paid or s.account_receipt is not null
 or (previous.sale_id is not null and previous.sale_id is distinct from s.id)
 then raise exception 'Drinks receipt does not match the confirmed change.' using errcode='40001'; end if;
 if previous.sale_id is null then
  insert into private.unpaid_sale_change_receipts values(
   s.id,p_business_id,p_request_id,p_customer_id,p_received_cash,p_received_transfer,p_change_owed);
 end if;
 delete from private.owe_empties_checkout_attempts where tx=attempt and p_owe_empties;
 delete from private.unpaid_sale_change_attempts where transaction_id=attempt;
 return reply||jsonb_build_object('unpaidCashChange',jsonb_build_object(
  'receivedCash',p_received_cash,'receivedTransfer',p_received_transfer,'amount',p_change_owed));
end $save$;
revoke all on function public.save_business_sale_with_unpaid_cash_change(
 uuid,uuid,uuid,date,integer,jsonb,jsonb,jsonb,integer,integer,integer,boolean
) from public,anon,authenticated,service_role;

-- Recover the original document without reopening the write gate or closing
-- an uncertain request. The existing status call owns the depot/owner check.
create function public.check_business_sale_unpaid_change(p_business_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $recover$
declare status jsonb; pinned jsonb; facts jsonb;
begin
 status:=public.check_business_sale_request(p_business_id,p_request_id,false);
 if status->>'status' is distinct from 'saved' then return status; end if;
 select s.request_payload->'unpaidCashChange',
  case when c.sale_id is not null then jsonb_build_object(
   'receivedCash',c.received_cash,'receivedTransfer',c.received_transfer,'amount',c.amount) end
 into strict pinned,facts
 from public.sales s
 left join private.unpaid_sale_change_receipts c
  on c.sale_id=s.id and c.business_id=s.business_id and c.request_id=s.request_id and c.customer_id=s.customer_id
 where s.business_id=p_business_id and s.request_id=p_request_id and s.id=(status->>'saleId')::uuid;
 if facts is distinct from pinned then
  raise exception 'The unpaid change receipt does not match the saved request.' using errcode='40001';
 end if;
 return case when facts is null then status else status||jsonb_build_object('unpaidCashChange',facts) end;
end $recover$;
revoke all on function public.check_business_sale_unpaid_change(uuid,uuid)
 from public,anon,authenticated,service_role;
rollback;
