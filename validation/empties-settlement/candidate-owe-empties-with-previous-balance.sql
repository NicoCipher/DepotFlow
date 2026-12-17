-- Rollback-only candidate. Invoke the existing previous-balance checkout
-- with the exact requested empties choice in its own transaction.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.save_business_sale_with_previous_balance_and_empties_owed(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_payment_method text,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_opening integer,p_old_amount integer,p_old_method text,p_tenders jsonb default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $call$
declare actor uuid:=auth.uid(); result jsonb; attempt bigint:=pg_catalog.txid_current();
begin
 if actor is null or p_customer_id is null or p_request_id is null
    or private.full_checkout_pilot_allowed(p_business_id) is not true
    or public.can_record_business_customer_payment(p_business_id) is distinct from true
 then raise exception using errcode='42501',message='This sale cannot use the one-off empties choice.'; end if;
 -- A dedicated entry point makes it impossible to supply deposit fields.
 -- The existing writer verifies the missing empties and pins this decision
 -- in the immutable request alongside the reviewed payment split.
 insert into private.owe_empties_checkout_attempts(tx,business_id,request_id,customer_id,actor_id)
 values(attempt,p_business_id,p_request_id,p_customer_id,actor);
 result:=public.save_business_sale_with_previous_balance(
   p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,p_lines,
   p_returned_crates,p_returned_bottles,p_opening,p_old_amount,p_old_method,p_tenders,
   null::bigint,null::integer,null::text);
 delete from private.owe_empties_checkout_attempts where tx=attempt;
 return result;
end $call$;
revoke all on function public.save_business_sale_with_previous_balance_and_empties_owed(
 uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,jsonb
) from public,anon,authenticated,service_role;
rollback;
