-- Disposable proof only, pinned to the exact scoped checkout writer.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table private.deposit_checkout_attempts add column optional_checkout boolean not null default false;
alter table private.sale_deposit_liabilities add column optional_checkout boolean not null default false;
do $candidate$
declare
 writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 rpc text:=pg_get_functiondef('public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)'::regprocedure);
 shortage text:=$old$  if v_deposit.transaction_id is not null and not (v_customer.empties_deposit_required and v_has_shortage) then
    raise exception using errcode='22023',message='There is no required deposit on this sale.';
  end if;$old$;
 charge text:='    perform private.record_sale_deposit_liability(p_business_id,v_id,p_request_id,v_deposit.revision,v_deposit.amount,v_deposit.method);';
 receipt text:=' is distinct from (actor,p_deposit_revision,p_deposit_received,p_deposit_method)';
 function_name text:='FUNCTION public.save_business_sale_with_deposit(';
 attempt text:='(txid_current(),p_business_id,p_request_id,actor,p_deposit_revision,p_deposit_received,p_deposit_method,null);';
 needle text;
begin
 if md5(writer)<>'51592b0ff6669b9864241241e371ff92' then
  raise exception 'Scoped sales writer changed; pin the new exact installed baseline';
 end if;
 foreach needle in array array[shortage,charge] loop
  if (length(writer)-length(replace(writer,needle,'')))/length(needle)<>1 then
   raise exception 'Missing unique writer hook';
  end if;
 end loop;
 foreach needle in array array[receipt,function_name,attempt] loop
  if (length(rpc)-length(replace(rpc,needle,'')))/length(needle)<>1 then
   raise exception 'Missing unique deposit RPC hook';
  end if;
 end loop;
 writer:=replace(writer,shortage,$new$  if v_deposit.transaction_id is not null then
    if v_deposit.optional_checkout then
      if p_customer_id is null or v_has_shortage is not true then
        raise exception using errcode='22023',message='A refundable deposit needs a named customer and missing empties.';
      end if;
      if v_customer.empties_deposit_required is not false then
        raise exception using errcode='40001',message='Customer deposit terms changed. Review the sale again.';
      end if;
      if private.full_checkout_pilot_allowed(p_business_id) is not true then
        raise exception using errcode='42501',message='Optional deposit checkout is unavailable for this depot.';
      end if;
    elsif not (v_customer.empties_deposit_required and v_has_shortage) then
      raise exception using errcode='22023',message='There is no required deposit on this sale.';
    end if;
  end if;$new$);
 writer:=replace(writer,charge,charge||$new$
    if v_deposit.optional_checkout then
      update private.sale_deposit_liabilities l set optional_checkout=true
       where l.business_id=p_business_id and l.sale_id=v_id and l.request_id=p_request_id;
      if not found then raise exception 'Optional deposit receipt was not recorded' using errcode='40001'; end if;
    end if;$new$);
 execute writer;
 execute replace(rpc,receipt,receipt||' or receipt.optional_checkout is distinct from false');
 execute replace(replace(replace(rpc,function_name,'FUNCTION public.save_business_sale_with_optional_deposit('),
  attempt,replace(attempt,'null);','null,true);')),receipt,receipt||' or receipt.optional_checkout is distinct from true');
end $candidate$;
revoke all on function public.save_business_sale_with_optional_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_sale_with_optional_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 to authenticated;
rollback;
