-- #130 candidate only. Attaches the transaction's locked and applied older
-- credits using its saved sale and private intent, not caller-supplied totals.
begin;
create function private.attach_checkout_older_empty_credit_receipt(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_sale_id uuid
) returns void
language plpgsql volatile security definer set search_path=''
as $attach$
declare
  v_intent private.checkout_older_empty_credit_intents%rowtype;
begin
  select * into v_intent from private.checkout_older_empty_credit_intents
  where business_id=p_business_id and request_id=p_request_id
    and customer_id=p_customer_id and actor_id=auth.uid() and writer_tx=txid_current();
  if not found or not exists (
    select 1 from public.sales s where s.business_id=p_business_id
    and s.customer_id=p_customer_id and s.request_id=p_request_id
    and s.id=p_sale_id and s.receipt_status='valid'
  ) then raise exception 'No matching in-flight checkout empty credit' using errcode='42501'; end if;

  insert into private.checkout_extra_empty_receipt_lines(
    business_id,sale_id,actor_id,kind,physical_type,disposition,quantity,previous_owed,remaining_before_sale)
  select p_business_id,p_sale_id,v_intent.actor_id,i->>'kind',i->>'type','older_debt',
    (i->>'credited')::int,(i->>'before')::int,(i->>'remainingBeforeTodaySale')::int
  from jsonb_array_elements(v_intent.credits) i
  on conflict (business_id,sale_id,kind,physical_type,disposition) do nothing;
  -- The deferred guard rejects missing, different or other-actor lines.
end;
$attach$;
revoke all on function private.attach_checkout_older_empty_credit_receipt(uuid,uuid,uuid,uuid)
from public,anon,authenticated,service_role;
commit;
