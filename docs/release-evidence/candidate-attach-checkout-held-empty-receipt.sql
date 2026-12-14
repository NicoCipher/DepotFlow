-- #130 candidate: attach held/unallocated pieces to the exact new sale.
-- These lines do not post available stock or change customer balances.
begin;
create function private.attach_checkout_held_empty_receipt(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_sale_id uuid
) returns void
language plpgsql volatile security definer set search_path=''
as $attach$
declare
  v_input private.checkout_extra_empty_request_inputs%rowtype;
  v_item jsonb;
  v_kind text;
  v_type text;
begin
  select * into v_input from private.checkout_extra_empty_request_inputs
  where business_id=p_business_id and request_id=p_request_id
    and customer_id=p_customer_id and actor_id=auth.uid() and writer_tx=txid_current();
  if not found or not exists(
    select 1 from public.sales s where s.business_id=p_business_id and s.id=p_sale_id
      and s.request_id=p_request_id and s.customer_id=p_customer_id and s.receipt_status='valid'
  ) then raise exception 'No matching in-flight checkout extra return' using errcode='42501'; end if;

  for v_item in select value from jsonb_array_elements(v_input.terms->'held') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Check the held return details' using errcode='22023'; end if;
    if (v_item-array['kind','type','disposition','quantity']) <> '{}'::jsonb
      or coalesce(v_item->>'kind','') not in ('crate','bottle')
      or coalesce(v_item->>'disposition','') not in ('hold','unallocated')
      or jsonb_typeof(v_item->'type') is distinct from 'string'
      or coalesce(v_item->>'type','')='' or length(v_item->>'type')>128
      or jsonb_typeof(v_item->'quantity') is distinct from 'number'
      or coalesce(v_item->>'quantity','') !~ '^[1-9][0-9]{0,8}$'
    then raise exception 'Check the held return details' using errcode='22023'; end if;
    v_kind := v_item->>'kind'; v_type := v_item->>'type';
    if (v_kind='crate' and not exists(select 1 from public.crate_types
          where business_id=p_business_id and not is_legacy and id::text=v_type))
     or (v_kind='bottle' and not exists(select 1 from public.products
          where business_id=p_business_id and bottles_returnable and bottle_type=v_type))
    then raise exception 'Choose the exact physical empty type in this depot' using errcode='22023'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(v_input.terms->'held') i
    group by i->>'kind',i->>'type',i->>'disposition' having count(*)>1)
  then raise exception 'Combine duplicate held returns' using errcode='22023'; end if;

  insert into private.checkout_extra_empty_receipt_lines(
    business_id,sale_id,actor_id,kind,physical_type,disposition,quantity)
  select p_business_id,p_sale_id,v_input.actor_id,i->>'kind',i->>'type',i->>'disposition',(i->>'quantity')::int
  from jsonb_array_elements(v_input.terms->'held') i
  on conflict (business_id,sale_id,kind,physical_type,disposition) do nothing;
end;
$attach$;
revoke all on function private.attach_checkout_held_empty_receipt(uuid,uuid,uuid,uuid)
from public,anon,authenticated,service_role;

-- One proof used by both commit and owner recovery. This is private and
-- does not authorize a caller or infer usable stock from held pieces.
create function private.assert_checkout_extra_empty_receipt(
  p_input private.checkout_extra_empty_request_inputs,p_sale uuid
) returns void language plpgsql set search_path=''
as $assert_receipt$
declare v_expected jsonb; v_observed jsonb;
begin
  select coalesce(jsonb_agg(i order by i->>'kind',i->>'type',i->>'disposition'),'[]'::jsonb)
    into v_expected from jsonb_array_elements(p_input.terms->'held') i;
  select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'type',r.physical_type,
    'disposition',r.disposition,'quantity',r.quantity)
    order by r.kind,r.physical_type,r.disposition),'[]'::jsonb) into v_observed
  from private.checkout_extra_empty_receipt_lines r
    where r.business_id=p_input.business_id and r.sale_id=p_sale and r.actor_id=p_input.actor_id
      and r.disposition in ('hold','unallocated');
  if v_expected is distinct from v_observed or exists (
    select 1 from private.checkout_extra_empty_receipt_lines r
    where r.business_id=p_input.business_id and r.sale_id=p_sale and r.actor_id<>p_input.actor_id
      and r.disposition in ('hold','unallocated')
  ) then raise exception 'Held returns do not match the saved checkout receipt' using errcode='23514'; end if;

  -- A valid locked intent and a valid receipt may still disagree with what
  -- was reviewed. Bind the physical credit and starting balance in the
  -- immutable request to this transaction's exact receipt.
  select coalesce(jsonb_agg(i order by i->>'kind',i->>'type'),'[]'::jsonb)
    into v_expected from jsonb_array_elements(p_input.terms->'credits') i;
  select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'type',r.physical_type,
    'quantity',r.quantity,'expectedOutstanding',r.previous_owed)
    order by r.kind,r.physical_type),'[]'::jsonb) into v_observed
  from private.checkout_extra_empty_receipt_lines r
    where r.business_id=p_input.business_id and r.sale_id=p_sale and r.actor_id=p_input.actor_id
      and r.disposition='older_debt';
  if v_expected is distinct from v_observed or exists (
    select 1 from private.checkout_extra_empty_receipt_lines r
    where r.business_id=p_input.business_id and r.sale_id=p_sale and r.actor_id<>p_input.actor_id
      and r.disposition='older_debt'
  ) then raise exception 'Older credits do not match the reviewed checkout' using errcode='23514'; end if;

  -- Compare with the ordinary writer's physical receipt rows, not the
  -- amounts used to reduce a sold product's obligation or held intake.
  select coalesce(jsonb_agg(i order by i->>'crateTypeId'),'[]'::jsonb)
    into v_expected from jsonb_array_elements(p_input.terms#>'{currentReturns,crates}') i;
  select coalesce(jsonb_agg(jsonb_build_object('crateTypeId',r.crate_type_id,'quantity',r.quantity)
    order by r.crate_type_id::text),'[]'::jsonb) into v_observed
    from public.sale_empty_crate_returns r where r.business_id=p_input.business_id and r.sale_id=p_sale;
  if v_expected is distinct from v_observed then
    raise exception 'Current returns do not match the reviewed checkout' using errcode='23514';
  end if;
  select coalesce(jsonb_agg(i order by i->>'bottleType'),'[]'::jsonb)
    into v_expected from jsonb_array_elements(p_input.terms#>'{currentReturns,bottles}') i;
  select coalesce(jsonb_agg(jsonb_build_object('bottleType',r.bottle_type,'quantity',r.quantity)
    order by r.bottle_type),'[]'::jsonb) into v_observed
    from public.sale_empty_bottle_returns r where r.business_id=p_input.business_id and r.sale_id=p_sale;
  if v_expected is distinct from v_observed then
    raise exception 'Current returns do not match the reviewed checkout' using errcode='23514';
  end if;
end;
$assert_receipt$;
revoke all on function private.assert_checkout_extra_empty_receipt(
  private.checkout_extra_empty_request_inputs,uuid) from public,anon,authenticated,service_role;

create or replace function private.require_checkout_extra_empty_input_sale()
returns trigger language plpgsql set search_path=''
as $require$
declare
  v_sale uuid;
begin
  select s.id into v_sale from public.sales s where s.business_id=new.business_id
    and s.request_id=new.request_id and s.customer_id=new.customer_id and s.receipt_status='valid';
  if v_sale is null then raise exception 'Extra returns require the same saved checkout' using errcode='23514'; end if;
  perform private.assert_checkout_extra_empty_receipt(new,v_sale);
  return null;
end;
$require$;

-- Staged owner recovery only. Reuse the existing authorization and request
-- fence. A valid ordinary receipt is not a substitute for this richer proof.
create function private.check_checkout_extra_empty_receipt(
  p_depot uuid,p_request uuid,p_close boolean default false
) returns jsonb language plpgsql volatile security definer set search_path=''
as $check_extra$
declare
  v_status jsonb; v_sale uuid; v_input private.checkout_extra_empty_request_inputs;
  v_lines jsonb;
begin
  v_status := public.check_business_deposit_sale_request(p_depot,p_request,p_close);
  if v_status->>'status' is distinct from 'saved' then return v_status; end if;
  v_sale := (v_status->>'saleId')::uuid;
  select i.* into v_input
  from private.checkout_extra_empty_request_inputs i
  join public.sales s on s.business_id=i.business_id and s.request_id=i.request_id
    and s.customer_id=i.customer_id and s.receipt_status='valid'
  where i.business_id=p_depot and i.request_id=p_request and s.id=v_sale and i.actor_id=auth.uid();
  if not found then raise exception 'No verified special checkout receipt' using errcode='23514'; end if;
  perform private.assert_checkout_extra_empty_receipt(v_input,v_sale);
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'kind',r.kind,'type',r.physical_type,'disposition',r.disposition,'quantity',r.quantity,
    'previousOwed',r.previous_owed,'remainingBeforeSale',r.remaining_before_sale))
    order by r.kind,r.physical_type,r.disposition)
    into v_lines
  from private.checkout_extra_empty_receipt_lines r
  where r.business_id=p_depot and r.sale_id=v_sale and r.actor_id=v_input.actor_id;
  if v_lines is null then raise exception 'Exact special checkout receipt unavailable' using errcode='23514'; end if;
  return v_status||jsonb_build_object('extraEmptyDisposition',v_lines);
end;
$check_extra$;
revoke all on function private.check_checkout_extra_empty_receipt(uuid,uuid,boolean)
from public,anon,authenticated,service_role;
commit;
