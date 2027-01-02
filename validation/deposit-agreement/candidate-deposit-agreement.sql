-- Disposable candidate only, after the existing atomic deposit checkout.
-- Reuse the existing attempt and liability, with exact agreement on the
-- original sale request. No permission or gate changes to existing routes.
alter table private.deposit_checkout_attempts add column agreement jsonb;
alter table private.sale_deposit_liabilities add column agreement jsonb;

create function private.valid_sale_deposit_agreement(a jsonb) returns boolean
language plpgsql immutable set search_path='' as $valid$
begin
 if jsonb_typeof(a) is distinct from 'object'
 or coalesce(a->>'pricing','') not in ('fixed','custom')
 or coalesce(a->>'refundPolicy','') not in ('complete-set','per-piece')
 then return false; end if;
 if a->>'pricing'='fixed' then
  return a-array['pricing','refundPolicy']='{}'::jsonb;
 end if;
 if a-array['pricing','refundPolicy','customAmount']<>'{}'::jsonb
 or jsonb_typeof(a->'customAmount') is distinct from 'number'
 or coalesce(a->>'customAmount','') !~ '^[1-9][0-9]{0,9}$' then return false; end if;
 return (a->>'customAmount')::numeric<=2147483647;
end $valid$;
revoke all on function private.valid_sale_deposit_agreement(jsonb) from public,anon,authenticated,service_role;
alter table private.deposit_checkout_attempts add constraint deposit_attempt_agreement_valid
 check(agreement is null or private.valid_sale_deposit_agreement(agreement));
alter table private.sale_deposit_liabilities add constraint deposit_liability_agreement_valid
 check(agreement is null or private.valid_sale_deposit_agreement(agreement));

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 charge text:=pg_get_functiondef('private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)'::regprocedure);
 lock_anchor text:=$x$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$x$;
 declare_anchor text:=' fresh boolean; line_count integer:=0;';
 receipt_anchor text:=' select * into existing from private.sale_deposit_liabilities d';
 prior_anchor text:='(p_request,actor,p_expected_revision,p_received,p_method)';
 whole_anchor text:='   complete_sets:=least(owed_crates,owed_bottles/sale_line.bottles_per_crate);';
 total_anchor text:=' if line_count=0 or total is distinct from p_received::numeric';
 insert_anchor text:='insert into private.sale_deposit_liabilities(business_id,sale_id,request_id,actor_id,terms_revision,amount,payment_method,components)';
 values_anchor text:='values(p_depot,p_sale,p_request,actor,p_expected_revision,p_received,p_method,components);';
 needle text;
begin
 if (length(w)-length(replace(w,lock_anchor,'')))/length(lock_anchor)<>1 then raise exception 'Expected checkout request lock missing'; end if;
 foreach needle in array array[declare_anchor,receipt_anchor,prior_anchor,whole_anchor,total_anchor,insert_anchor,values_anchor] loop
  if (length(charge)-length(replace(charge,needle,'')))/length(needle)<>1 then raise exception 'Expected deposit writer anchor missing: %',needle; end if;
 end loop;
 w:=replace(w,lock_anchor,$x$  select * into v_deposit from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
    and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid();
  if v_deposit.agreement is not null then
    v_payload:=v_payload||jsonb_build_object('depositAgreement',v_deposit.agreement);
  end if;
$x$||lock_anchor);
 execute w;
 charge:=replace(charge,declare_anchor,declare_anchor||E'\n agreement jsonb; custom_total numeric;');
 charge:=replace(charge,receipt_anchor,$x$ select t.agreement into agreement from private.deposit_checkout_attempts t
  where t.transaction_id=txid_current() and t.business_id=p_depot and t.request_id=p_request
  and t.actor_id=actor and t.new_sale_id=p_sale;
 if agreement is not null and not private.valid_sale_deposit_agreement(agreement)
 then raise exception 'Check the deposit agreement' using errcode='22023'; end if;
 custom_total:=case when agreement->>'pricing'='custom' then (agreement->>'customAmount')::numeric end;
$x$||receipt_anchor);
 charge:=replace(charge,prior_anchor,prior_anchor||' or existing.agreement is distinct from agreement');
 charge:=replace(charge,whole_anchor,$x$   if agreement->>'refundPolicy' is distinct from 'per-piece' then
    complete_sets:=least(owed_crates,owed_bottles/sale_line.bottles_per_crate);
   end if;$x$);
 charge:=replace(charge,total_anchor,$x$ if custom_total is not null then
  if total<=0 or jsonb_array_length(components)=0 then
   raise exception 'Review the physical shortage before taking a custom deposit' using errcode='22023'; end if;
  -- Allocate the one seller-entered total by cumulative standard component
  -- values, in the existing product/kind order. All arithmetic is exact;
  -- the final cumulative share is always the precise total collected.
  select jsonb_agg(x||jsonb_build_object('customAmount',
    floor(custom_total*cumulative/total)-floor(custom_total*(cumulative-weight)/total)) order by ord)
  into components from (
   select x,ord,weight,sum(weight) over(order by ord) cumulative
   from (select x,ord,(x->>'quantity')::numeric*(x->>'unitAmount')::numeric weight
         from jsonb_array_elements(components) with ordinality t(x,ord)) weights
  ) apportioned;
  total:=custom_total;
 end if;
$x$||total_anchor);
 charge:=replace(charge,insert_anchor,replace(insert_anchor,'components)','components,agreement)'));
 charge:=replace(charge,values_anchor,replace(values_anchor,'components);','components,agreement);'));
 execute charge;
end $install$;

-- Same normal single-tender deposit save, with a mandatory explicit
-- agreement parameter. Existing required-deposit check is still enforced
-- by private.save_business_sale_v2. No optional/split rollout in this slice.
create function public.save_business_sale_with_deposit(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_paid numeric,p_payment_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_deposit_revision bigint,p_deposit_received integer,p_deposit_method text,p_deposit_agreement jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare reply jsonb; receipt private.sale_deposit_liabilities%rowtype; actor uuid:=auth.uid();
begin
 if actor is null or p_business_id is null or p_request_id is null
 or private.business_sale_write_allowed(p_business_id,actor) is distinct from true
 then raise exception 'Deposit checkout unavailable' using errcode='42501'; end if;
 if p_deposit_revision is null or p_deposit_revision<1 or p_deposit_received is null or p_deposit_received<1
 or p_deposit_method is null or p_deposit_method not in ('cash','transfer','pos')
 or not private.valid_sale_deposit_agreement(p_deposit_agreement)
 then raise exception 'Check the deposit agreement and payment' using errcode='22023'; end if;
 insert into private.deposit_checkout_attempts(transaction_id,business_id,request_id,actor_id,revision,amount,method,new_sale_id,agreement)
 values(txid_current(),p_business_id,p_request_id,actor,p_deposit_revision,p_deposit_received,p_deposit_method,null,p_deposit_agreement);
 reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,
  p_lines,p_returned_crates,p_returned_bottles);
 select * into receipt from private.sale_deposit_liabilities l
 where l.business_id=p_business_id and l.sale_id=(reply->>'id')::uuid and l.request_id=p_request_id;
 if not found or (receipt.actor_id,receipt.terms_revision,receipt.amount,receipt.payment_method,receipt.agreement)
 is distinct from (actor,p_deposit_revision,p_deposit_received,p_deposit_method,p_deposit_agreement)
 then raise exception 'This request does not match its saved deposit' using errcode='40001'; end if;
 delete from private.deposit_checkout_attempts t where t.transaction_id=txid_current();
 return reply||jsonb_build_object('deposit',jsonb_build_object('amount',receipt.amount,'method',receipt.payment_method,'agreement',receipt.agreement));
end $save$;
revoke all on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)
 to authenticated;

-- Reuse the same authorized recovery endpoint while the sale gate is paused.
-- Legacy receipts keep their exact prior shape.
do $recovery$
declare w text:=pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure);
 anchor text:=$x$select jsonb_build_object('amount',l.amount,'method',l.payment_method) into deposit$x$;
begin
 if (length(w)-length(replace(w,anchor,'')))/length(anchor)<>1 then raise exception 'Expected deposit recovery anchor missing'; end if;
 execute replace(w,anchor,$x$select jsonb_build_object('amount',l.amount,'method',l.payment_method)||
  case when l.agreement is null then '{}'::jsonb else jsonb_build_object('agreement',l.agreement) end into deposit$x$);
end $recovery$;

-- No new configuration: signed owner can use this only where the existing
-- checkout writer allows that owner to record the sale.
create function public.owner_deposit_agreement_available(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $capability$
 select coalesce(private.business_sale_write_allowed(p_business_id,auth.uid()),false);
$capability$;
revoke all on function public.owner_deposit_agreement_available(uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_deposit_agreement_available(uuid) to authenticated;

-- Preserve the original standard receipt/refund behavior. On a custom
-- component, physical returns still count even when its rounded credit is
-- zero. No zero-value credit or refund payout record is created.
do $returns$
declare
 ret text:=pg_get_functiondef('private.accept_exact_deposit_return(uuid,uuid,uuid,uuid,text,integer,uuid,integer,text,integer)'::regprocedure);
 view_def text:=pg_get_functiondef('public.owner_customer_deposit_returns(uuid,uuid,integer,boolean)'::regprocedure);
 complete_anchor text:='  release_units:=least(already_crates+p_crates,(already_bottles+p_bottles)/pockets)-used;';
 piece_anchor text:='  release_units:=p_units;';
 credit_anchor text:=$x$ value:=release_units::numeric*(item->>'unitAmount')::integer;$x$;
 write_anchor text:=' if release_units>0 then';
 view_field text:=$x$(line->>'unitAmount')::integer unit_amount,(line->>'quantity')::integer original_units,$x$;
 view_json text:=$x$'creditEarned',earned,'payoutRecorded',paid)$x$;
 anchor text;
begin
 foreach anchor in array array[complete_anchor,piece_anchor,credit_anchor,write_anchor] loop
  if (length(ret)-length(replace(ret,anchor,'')))/length(anchor)<>1 then raise exception 'Deposit return writer anchor missing: %',anchor; end if;
 end loop;
 foreach anchor in array array[view_field,view_json] loop
  if (length(view_def)-length(replace(view_def,anchor,'')))/length(anchor)<>1 then raise exception 'Deposit return view anchor missing'; end if;
 end loop;
 ret:=replace(ret,complete_anchor,$x$  if item ? 'customAmount' then
   used:=least(already_crates,already_bottles/pockets);
  end if;
$x$||complete_anchor);
 ret:=replace(ret,piece_anchor,$x$  if item ? 'customAmount' then
   select coalesce(sum(requested_units),0) into used from private.deposit_return_intakes
    where business_id=p_depot and sale_id=p_sale and product_id=p_product and kind=p_kind;
  end if;
$x$||piece_anchor);
 ret:=replace(ret,credit_anchor,$x$ if item ? 'customAmount' then
  value:=floor((item->>'customAmount')::numeric*(used+release_units)/charged_units)
    -floor((item->>'customAmount')::numeric*used/charged_units);
 else
  value:=release_units::numeric*(item->>'unitAmount')::integer;
 end if;$x$);
 ret:=replace(ret,write_anchor,' if release_units>0 and value>0 then');
 execute ret;
 view_def:=replace(view_def,view_field,view_field||$x$(line->>'customAmount')::integer custom_amount,$x$);
 view_def:=replace(view_def,view_json,view_json||$x$||case when custom_amount is null then '{}'::jsonb else jsonb_build_object('customAmount',custom_amount) end$x$);
 execute view_def;
end $returns$;
