-- Rollback-only preview. Existing checkout callers retain their normal rules.
begin;
create table private.owe_empties_checkout_attempts (
  tx bigint primary key, business_id uuid not null, request_id uuid not null,
  customer_id uuid not null, actor_id uuid not null
);
alter table private.owe_empties_checkout_attempts enable row level security;
revoke all on private.owe_empties_checkout_attempts from public,anon,authenticated,service_role;

create function private.owe_empties_for_sale(d uuid,r uuid,c uuid,a uuid)
returns boolean language sql volatile set search_path='' as $intent$
 select exists(select 1 from private.owe_empties_checkout_attempts q
  where q.tx=pg_catalog.txid_current() and q.business_id=d and q.request_id=r
    and q.customer_id=c and q.actor_id=a);
$intent$;
revoke all on function private.owe_empties_for_sale(uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;

do $patch$
declare
 writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 lock_line text:='  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||'':''||p_request_id::text,0));';
 require_line text:='  if v_customer.empties_deposit_required and v_has_shortage and v_deposit.transaction_id is null then';
 before_line text:='  if v_customer.empties_deposit_required and v_has_shortage and v_deposit.transaction_id is null and not private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) then';
 marker text;
begin
 foreach marker in array array[lock_line,require_line] loop
  if (length(writer)-length(replace(writer,marker,'')))/length(marker)<>1
  then raise exception 'Unexpected sales writer; review exact hook'; end if;
 end loop;
 -- Keep the new settlement choice in the immutable request payload. An
 -- ordinary or deposit attempt cannot replay the same sale as this mode.
 writer:=replace(writer,lock_line,$new$  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) then
    v_payload:=v_payload||jsonb_build_object('emptySettlement','owe-this-sale');
  end if;
$new$||lock_line);
 writer:=replace(writer,require_line,$new$  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) and
      (v_has_shortage is not true or v_deposit.transaction_id is not null)
  then raise exception using errcode='22023',message='Only missing empties can be left owed without a deposit.'; end if;
$new$||before_line);
 execute writer;
end $patch$;

create function public.save_business_sale_with_empties_owed(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_payment_method text,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $call$
declare result jsonb;
begin
 if auth.uid() is null or p_customer_id is null or p_request_id is null or
    private.full_checkout_pilot_allowed(p_business_id) is not true then
    raise exception using errcode='42501',message='This sale cannot use the one-off empties choice.';
 end if;
 insert into private.owe_empties_checkout_attempts
 values(pg_catalog.txid_current(),p_business_id,p_request_id,p_customer_id,auth.uid());
 result:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,
   p_paid,p_payment_method,p_lines,p_returned_crates,p_returned_bottles);
 delete from private.owe_empties_checkout_attempts where tx=pg_catalog.txid_current();
 return result;
end $call$;
revoke all on function public.save_business_sale_with_empties_owed(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)
 from public,anon,authenticated,service_role;
rollback;
