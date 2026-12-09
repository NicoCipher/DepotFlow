-- Opt-in candidate only. No installation or release-gate changes are made by merging.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- The sale retains its real business, request, items and receipt, but no customer.
alter table public.sales alter column customer_id drop not null;
alter table public.sales add constraint walk_in_sale_is_paid_and_scoped
 check(customer_id is not null or (business_id is not null and total_amount>0 and paid_amount=total_amount))
 not valid;

create table private.walk_in_sale_context (
  tx bigint primary key, business_id uuid not null, request_id uuid not null, actor_id uuid not null
);
alter table private.walk_in_sale_context enable row level security;
revoke all on private.walk_in_sale_context from public,anon,authenticated,service_role;
create function private.matches_walk_in_sale(uuid,uuid) returns boolean
 language sql volatile set search_path='' as $scope$
 select exists(select from private.walk_in_sale_context
  where tx=pg_catalog.txid_current() and business_id=$1 and request_id=$2 and actor_id=auth.uid());
$scope$;
revoke all on function private.matches_walk_in_sale(uuid,uuid) from public,anon,authenticated,service_role;

-- Require exactly one occurrence of every expected anchor; fail closed on drift.
create function pg_temp.walk_in_replace(source text, anchor text, replacement text) returns text
 language plpgsql as $replace$
 begin
  if (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1 then
   raise exception 'Walk-in candidate does not match installed checkout: %',left(anchor,70);
  end if;
  return replace(source,anchor,replacement);
 end;
$replace$;

do $patch$
declare
 writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 guard text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 receipt text:=pg_get_functiondef('private.capture_receipt_business()'::regprocedure);
begin
 if position('private.lock_full_checkout_pilot(p_business_id)' in writer)=0
   or position('private.business_sale_context_matches(new.business_id,new.request_id)' in guard)=0
   or position('private.deposit_checkout_attempts' in writer)=0 then
  raise exception 'Expected scoped checkout, sales guard, and deposit stack';
 end if;
 writer:=pg_temp.walk_in_replace(writer,
  'or p_customer_id is null or p_business_date is null',
  'or (p_customer_id is null and not private.matches_walk_in_sale(p_business_id,p_request_id)) or p_business_date is null');
 writer:=pg_temp.walk_in_replace(writer,
  '  select * into v_customer from public.customers where id=p_customer_id',
  '  if p_customer_id is not null then' || E'\n' ||
  '  select * into v_customer from public.customers where id=p_customer_id');
 writer:=pg_temp.walk_in_replace(writer,
  $old$    raise exception using errcode='22023',message='This customer is archived. Restore them before recording a new sale.';
  end if;$old$,
  $new$    raise exception using errcode='22023',message='This customer is archived. Restore them before recording a new sale.';
  end if;
  end if;$new$);
 writer:=pg_temp.walk_in_replace(writer,'  if p_paid>v_total then',
  $new$  if p_customer_id is null and (not private.matches_walk_in_sale(p_business_id,p_request_id)
      or p_paid<>v_total or v_total<=0 or v_has_shortage or v_deposit.transaction_id is not null
      or exists(select 1 from jsonb_array_elements(p_lines) x
        where coalesce(x->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb)) then
    raise exception using errcode='22023',message='Walk-in sales must be paid in full with no deposit or empties owed.';
  end if;
  if p_paid>v_total then$new$);
 guard:=pg_temp.walk_in_replace(guard,
  $old$      if not exists(select 1 from public.customers c where c.id=new.customer_id and c.business_id=new.business_id) then
        raise exception 'Business sale customer does not belong to this depot'$old$,
  $new$      if not ((new.customer_id is null and private.matches_walk_in_sale(new.business_id,new.request_id))
        or exists(select 1 from public.customers c where c.id=new.customer_id and c.business_id=new.business_id)) then
        raise exception 'Business sale customer does not belong to this depot'$new$);
 receipt:=pg_temp.walk_in_replace(receipt,
  $old$  if v_customer_name is null then$old$,
  $new$  if new.business_id is not null and new.customer_id is null
    and private.matches_walk_in_sale(new.business_id,new.request_id) then
    v_customer_name:='Walk-in customer';
  end if;
  if v_customer_name is null then$new$);
 execute writer;
 execute guard;
 execute receipt;
end;
$patch$;

create function public.can_record_walk_in_sale(p_business_id uuid) returns boolean
 language sql volatile security definer set search_path='' as $capability$
 select coalesce(public.can_record_business_sale(p_business_id),false);
$capability$;
revoke all on function public.can_record_walk_in_sale(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_record_walk_in_sale(uuid) to authenticated;

create function public.save_walk_in_sale(
 p_business_id uuid,p_request_id uuid,p_business_date date,p_paid numeric,p_payment_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $walk$
declare reply jsonb;
begin
 if auth.uid() is null or p_request_id is null or not public.can_record_walk_in_sale(p_business_id) then
  raise exception 'Walk-in checkout is unavailable for this depot' using errcode='42501';
 end if;
 if p_paid is null or p_paid<=0 then
  raise exception 'Walk-in sales must be paid in full with no deposit or empties owed.' using errcode='22023';
 end if;
 if p_payment_method is null or p_payment_method not in ('cash','transfer','pos') then
  raise exception 'Choose a walk-in payment method' using errcode='22023';
 end if;
 insert into private.walk_in_sale_context values(pg_catalog.txid_current(),p_business_id,p_request_id,auth.uid());
 reply:=private.save_business_sale_v2(p_business_id,p_request_id,null,p_business_date,p_paid,p_payment_method,
  p_lines,p_returned_crates,p_returned_bottles);
 delete from private.walk_in_sale_context where tx=pg_catalog.txid_current();
 return reply;
end;
$walk$;
revoke all on function public.save_walk_in_sale(uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.save_walk_in_sale(uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb) to authenticated;
commit;
