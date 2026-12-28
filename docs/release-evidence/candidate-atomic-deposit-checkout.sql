-- Rehearsal only. Preserve all existing sales gates and never enable a depot.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.deposit_checkout_attempts (
 transaction_id bigint primary key, business_id uuid not null, request_id uuid not null,
 actor_id uuid not null, revision bigint not null, amount integer not null,
 method text not null, new_sale_id uuid
);
alter table private.deposit_checkout_attempts enable row level security;
revoke all on private.deposit_checkout_attempts from public,anon,authenticated,service_role;

-- Pin both dependencies. The sale keeps its original pricing, stock, credit,
-- request fence and owner checks; limited hooks add deposit authorization and
-- the atomic ledger write before the existing transaction context is cleared.
do $install$
declare
 writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 charge text:=pg_get_functiondef('private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)'::regprocedure);
 declaration text:='  v_has_shortage boolean := false;';
 existing_sale text:='    if v_sale.request_payload is distinct from v_payload then';
 shortage text:=$old$  if v_customer.empties_deposit_required and v_has_shortage then
    raise exception using errcode='22023',message='This customer requires an empties deposit. Deposit handling is not enabled for shortages yet.';
  end if;$old$;
 clear_context text:=$old$  perform pg_catalog.set_config('depotflow.business_sale_business_id','',true);$old$;
 fresh text:=$old$ if fresh is distinct from true
 then raise exception 'Record the deposit together with the new sale' using errcode='42501'; end if;$old$;
 anchor text;
begin
 if md5(writer)<>'1e01d49aa0b5c6aa6cc48cf1e775441f' then
  raise exception 'Sales writer changed; review deposit checkout against the new baseline';
 end if;
 foreach anchor in array array[declaration,existing_sale,shortage,clear_context] loop
  if (length(writer)-length(replace(writer,anchor,'')))/length(anchor)<>1 then
   raise exception 'Cannot find the expected deposit checkout hook';
  end if;
 end loop;
 if (length(charge)-length(replace(charge,fresh,'')))/length(fresh)<>1 then
  raise exception 'Cannot find the expected deposit freshness check';
 end if;
 execute replace(charge,fresh,$new$ if fresh is distinct from true and not exists (
  select from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
   and t.business_id=p_depot and t.request_id=p_request and t.actor_id=actor and t.new_sale_id=p_sale
 )
 then raise exception 'Record the deposit together with the new sale' using errcode='42501'; end if;$new$);
 writer:=replace(writer,declaration,declaration||E'\n  v_deposit private.deposit_checkout_attempts%rowtype;');
 writer:=replace(writer,existing_sale,$new$    if exists(select from private.sale_deposit_liabilities l where l.business_id=p_business_id and l.sale_id=v_sale.id)
      and not exists(select from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
       and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid())
    then raise exception using errcode='22023',message='This sale includes a refundable deposit. Check its saved receipt.'; end if;
$new$||existing_sale);
 writer:=replace(writer,shortage,$new$  select * into v_deposit from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
   and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid();
  if v_customer.empties_deposit_required and v_has_shortage and v_deposit.transaction_id is null then
    raise exception using errcode='22023',message='Record the refundable deposit with this sale.';
  end if;
  if v_deposit.transaction_id is not null and not (v_customer.empties_deposit_required and v_has_shortage) then
    raise exception using errcode='22023',message='There is no required deposit on this sale.';
  end if;$new$);
 writer:=replace(writer,clear_context,$new$  if v_deposit.transaction_id is not null then
    update private.deposit_checkout_attempts t set new_sale_id=v_id where t.transaction_id=v_deposit.transaction_id;
    perform private.record_sale_deposit_liability(p_business_id,v_id,p_request_id,v_deposit.revision,v_deposit.amount,v_deposit.method);
  end if;
$new$||clear_context);
 execute writer;
end $install$;

create function public.save_business_sale_with_deposit(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_paid numeric,p_payment_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_deposit_revision bigint,p_deposit_received integer,p_deposit_method text
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare reply jsonb; receipt private.sale_deposit_liabilities%rowtype; actor uuid:=auth.uid();
begin
 if p_request_id is null or p_business_id is null or actor is null
  or p_deposit_revision is null or p_deposit_revision<1 or p_deposit_received is null or p_deposit_received<1
  or p_deposit_method is null or p_deposit_method not in ('cash','transfer','pos')
 then raise exception 'Check the deposit payment' using errcode='22023'; end if;
 insert into private.deposit_checkout_attempts values
 (txid_current(),p_business_id,p_request_id,actor,p_deposit_revision,p_deposit_received,p_deposit_method,null);
 reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,
  p_lines,p_returned_crates,p_returned_bottles);
 select * into receipt from private.sale_deposit_liabilities l
  where l.business_id=p_business_id and l.sale_id=(reply->>'id')::uuid and l.request_id=p_request_id;
 if not found or (receipt.actor_id,receipt.terms_revision,receipt.amount,receipt.payment_method)
  is distinct from (actor,p_deposit_revision,p_deposit_received,p_deposit_method)
 then raise exception 'This request does not match its saved deposit' using errcode='40001'; end if;
 delete from private.deposit_checkout_attempts t where t.transaction_id=txid_current();
 return reply||jsonb_build_object('deposit',jsonb_build_object('amount',receipt.amount,'method',receipt.payment_method));
end $save$;
revoke all on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 to authenticated;

create function public.check_business_deposit_sale_request(p_business_id uuid,p_request_id uuid,p_close boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $check$
declare result jsonb; sale public.sales%rowtype; deposit jsonb;
begin
 result:=public.check_business_sale_request(p_business_id,p_request_id,p_close);
 if result->>'status' is distinct from 'saved' then return result; end if;
 select * into strict sale from public.sales s where s.business_id=p_business_id and s.id=(result->>'saleId')::uuid;
 select jsonb_build_object('amount',l.amount,'method',l.payment_method) into deposit
 from private.sale_deposit_liabilities l where l.business_id=p_business_id and l.sale_id=sale.id;
 return result||jsonb_build_object('total',sale.total_amount,'paid',sale.paid_amount,
  'owing',sale.total_amount-sale.paid_amount,'deposit',deposit);
end $check$;
revoke all on function public.check_business_deposit_sale_request(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.check_business_deposit_sale_request(uuid,uuid,boolean) to authenticated;
commit;
