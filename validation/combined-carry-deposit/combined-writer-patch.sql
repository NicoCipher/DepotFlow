-- DISPOSABLE CANDIDATE ONLY. NO PUBLIC EXECUTE GRANT.
alter table private.deposit_checkout_attempts add column carrier_selection jsonb
 check (carrier_selection is null or jsonb_typeof(carrier_selection)='array');
do $baseline$
begin
 if md5(pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure)) is distinct from 'd464b1ad862dac27ac0b6e28c6b79241' then raise exception 'Fixture dependency changed: w'; end if;
 if md5(pg_get_functiondef('private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)'::regprocedure)) is distinct from '8aa5c78eef1ef8796b42196bce580ba8' then raise exception 'Fixture dependency changed: c'; end if;
 if md5(pg_get_functiondef('private.save_checkout_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean,text)'::regprocedure)) is distinct from '734180c2d841d3cd8b7bf3d5ae3bd43e' then raise exception 'Fixture dependency changed: b'; end if;
end $baseline$;
do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 c text:=pg_get_functiondef('private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)'::regprocedure);
 b text:=pg_get_functiondef('private.save_checkout_with_bare_crates(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,jsonb,boolean,text)'::regprocedure);
begin
 if (length(w)-length(replace(w,$anchor0$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$anchor0$,'')))/length($anchor0$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$anchor0$)<>1 then raise exception 'Fixture hook 0 changed'; end if;
 w:=replace(w,$anchor0$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$anchor0$,$anchor0$  if v_deposit.carrier_selection is not null then
    v_payload:=v_payload||jsonb_build_object('carryCrates',v_deposit.carrier_selection,
      'carryDeposit',jsonb_build_object('revision',v_deposit.revision,'amount',v_deposit.amount,
        'method',v_deposit.method,'optional',v_deposit.optional_checkout));
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$anchor0$);
 if (length(w)-length(replace(w,$anchor1$  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) and
      (v_has_shortage is not true or v_deposit.transaction_id is not null)$anchor1$,'')))/length($anchor1$  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) and
      (v_has_shortage is not true or v_deposit.transaction_id is not null)$anchor1$)<>1 then raise exception 'Fixture hook 1 changed'; end if;
 w:=replace(w,$anchor1$  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) and
      (v_has_shortage is not true or v_deposit.transaction_id is not null)$anchor1$,$anchor1$  if v_deposit.carrier_selection is not null then
    v_has_shortage:=true;
  end if;
  if private.owe_empties_for_sale(p_business_id,p_request_id,p_customer_id,auth.uid()) and
      (v_has_shortage is not true or v_deposit.transaction_id is not null)$anchor1$);
 if (length(c)-length(replace(c,$anchor2$ agreement jsonb; custom_total numeric;$anchor2$,'')))/length($anchor2$ agreement jsonb; custom_total numeric;$anchor2$)<>1 then raise exception 'Fixture hook 2 changed'; end if;
 c:=replace(c,$anchor2$ agreement jsonb; custom_total numeric;$anchor2$,$anchor2$ agreement jsonb; custom_total numeric;
 carrier_selection jsonb; carrier jsonb; carrier_rate jsonb;
 carrier_id uuid; carrier_quantity integer; carrier_unit integer;$anchor2$);
 if (length(c)-length(replace(c,$anchor3$ select t.agreement into agreement from private.deposit_checkout_attempts t$anchor3$,'')))/length($anchor3$ select t.agreement into agreement from private.deposit_checkout_attempts t$anchor3$)<>1 then raise exception 'Fixture hook 3 changed'; end if;
 c:=replace(c,$anchor3$ select t.agreement into agreement from private.deposit_checkout_attempts t$anchor3$,$anchor3$ select t.agreement,t.carrier_selection into agreement,carrier_selection from private.deposit_checkout_attempts t$anchor3$);
 if (length(c)-length(replace(c,$anchor4$ custom_total:=case when agreement->>'pricing'='custom' then (agreement->>'customAmount')::numeric end;$anchor4$,'')))/length($anchor4$ custom_total:=case when agreement->>'pricing'='custom' then (agreement->>'customAmount')::numeric end;$anchor4$)<>1 then raise exception 'Fixture hook 4 changed'; end if;
 c:=replace(c,$anchor4$ custom_total:=case when agreement->>'pricing'='custom' then (agreement->>'customAmount')::numeric end;$anchor4$,$anchor4$ if carrier_selection is not null and (
   agreement->>'refundPolicy' is distinct from 'per-piece'
   or sale_row.request_payload->'carryCrates' is distinct from carrier_selection
 ) then raise exception 'Review the exact carrier deposit agreement' using errcode='22023'; end if;
 custom_total:=case when agreement->>'pricing'='custom' then (agreement->>'customAmount')::numeric end;$anchor4$);
 if (length(c)-length(replace(c,$anchor5$'quantity',component.units,'unitAmount',component.unit_amount));$anchor5$,'')))/length($anchor5$'quantity',component.units,'unitAmount',component.unit_amount));$anchor5$)<>1 then raise exception 'Fixture hook 5 changed'; end if;
 c:=replace(c,$anchor5$'quantity',component.units,'unitAmount',component.unit_amount));$anchor5$,$anchor5$'quantity',component.units,'unitAmount',component.unit_amount)
    || case when carrier_selection is null then '{}'::jsonb else jsonb_build_object(
      'origin','drink','componentKey','drink:'||sale_line.product_id::text||':'||component.kind) end);$anchor5$);
 if (length(c)-length(replace(c,$anchor6$ if custom_total is not null then$anchor6$,'')))/length($anchor6$ if custom_total is not null then$anchor6$)<>1 then raise exception 'Fixture hook 6 changed'; end if;
 c:=replace(c,$anchor6$ if custom_total is not null then$anchor6$,$anchor6$ if carrier_selection is not null then
  -- Carrier identity is independent of the sold drink. Price the exact
  -- physical selection once, before custom apportionment.
  for carrier in select x from jsonb_array_elements(carrier_selection) x loop
   carrier_id:=(carrier->>'crateTypeId')::uuid;
   carrier_quantity:=(carrier->>'quantity')::integer;
   select x into carrier_rate from jsonb_array_elements(terms->'crates') x
    where x->>'crateTypeId'=carrier_id::text;
   if carrier_rate is null or carrier_rate->>'pockets' is distinct from carrier->>'pocketCount'
   then raise exception 'Set an exact deposit rate for the selected carry crate' using errcode='22023'; end if;
   carrier_unit:=(carrier_rate->>'crateOnlyAmount')::integer;
   if carrier_unit is null or carrier_unit<1 then
    raise exception 'Set the missing carry-crate deposit rate' using errcode='22023'; end if;
   perform 1 from public.crate_types t where t.business_id=p_depot and t.id=carrier_id
    and not t.is_legacy and t.pocket_count=(carrier->>'pocketCount')::integer
    and t.empty_family=carrier->>'family'
    and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=carrier_rate->>'physicalIdentity'
    for share;
   if not found then raise exception 'Selected carry crate changed' using errcode='40001'; end if;
   total:=total+carrier_quantity::numeric*carrier_unit;
   if total>2147483647 then raise exception 'Deposit amount is too large' using errcode='22023'; end if;
   components:=components||jsonb_build_array(jsonb_build_object(
    'origin','carry-crate','componentKey','carry:'||carrier_id::text||':bare-crate',
    'crateTypeId',carrier_id,'pockets',(carrier->>'pocketCount')::integer,
    'kind','bare-crate','quantity',carrier_quantity,'unitAmount',carrier_unit));
  end loop;
 end if;
 if custom_total is not null then$anchor6$);
 if (length(b)-length(replace(b,$anchor7$  before_stock integer; before_owed integer; input_stock integer; posted_return bigint;$anchor7$,'')))/length($anchor7$  before_stock integer; before_owed integer; input_stock integer; posted_return bigint;$anchor7$)<>1 then raise exception 'Fixture hook 7 changed'; end if;
 b:=replace(b,$anchor7$  before_stock integer; before_owed integer; input_stock integer; posted_return bigint;$anchor7$,$anchor7$  before_stock integer; before_owed integer; input_stock integer; posted_return bigint;
  combined_attempt private.deposit_checkout_attempts%rowtype;
  combined boolean:=false;$anchor7$);
 if (length(b)-length(replace(b,$anchor8$  selection:=private.checkout_bare_crate_selection(p_selection);$anchor8$,'')))/length($anchor8$  selection:=private.checkout_bare_crate_selection(p_selection);$anchor8$)<>1 then raise exception 'Fixture hook 8 changed'; end if;
 b:=replace(b,$anchor8$  selection:=private.checkout_bare_crate_selection(p_selection);$anchor8$,$anchor8$  selection:=private.checkout_bare_crate_selection(p_selection);
  select * into combined_attempt from private.deposit_checkout_attempts t
    where t.transaction_id=txid_current() and t.business_id=p_business_id
      and t.request_id=p_request_id and t.actor_id=actor;
  combined:=combined_attempt.carrier_selection is not null;
  if combined and (combined_attempt.carrier_selection is distinct from selection
    or p_ordinary_method is null or p_owes_empties or p_tenders is not null)
  then raise exception 'Review the combined carrier receipt' using errcode='22023'; end if;$anchor8$);
 if (length(b)-length(replace(b,$anchor9$    perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id
      and c.empties_deposit_required is false for share;
    if not found then raise exception 'Carry crates with a required deposit need separate review.' using errcode='22023'; end if;$anchor9$,'')))/length($anchor9$    perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id
      and c.empties_deposit_required is false for share;
    if not found then raise exception 'Carry crates with a required deposit need separate review.' using errcode='22023'; end if;$anchor9$)<>1 then raise exception 'Fixture hook 9 changed'; end if;
 b:=replace(b,$anchor9$    perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id
      and c.empties_deposit_required is false for share;
    if not found then raise exception 'Carry crates with a required deposit need separate review.' using errcode='22023'; end if;$anchor9$,$anchor9$    if not combined then
      perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id
        and c.empties_deposit_required is false for share;
      if not found then raise exception 'Carry crates with a required deposit need separate review.' using errcode='22023'; end if;
    end if;$anchor9$);
 if (length(b)-length(replace(b,$anchor10$    if p_owes_empties then
      result:=public.save_business_sale_with_empties_owed($anchor10$,'')))/length($anchor10$    if p_owes_empties then
      result:=public.save_business_sale_with_empties_owed($anchor10$)<>1 then raise exception 'Fixture hook 10 changed'; end if;
 b:=replace(b,$anchor10$    if p_owes_empties then
      result:=public.save_business_sale_with_empties_owed($anchor10$,$anchor10$    if combined then
      result:=private.save_business_sale_v2(
        p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_ordinary_method,p_lines,p_returned_crates,p_returned_bottles);
    elsif p_owes_empties then
      result:=public.save_business_sale_with_empties_owed($anchor10$);
 execute w;
 execute c;
 execute b;
end $install$;
create function public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_payment_method text,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_selection jsonb,p_deposit_revision bigint,p_deposit_received integer,p_deposit_method text,
 p_deposit_agreement jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $combined$
declare
 actor uuid:=auth.uid(); selection jsonb; optional boolean;
 reply jsonb; receipt private.sale_deposit_liabilities%rowtype; saved_id uuid; stored_selection jsonb;
begin
 if p_business_id is null or p_request_id is null or p_customer_id is null or actor is null
  or private.business_sale_write_allowed(p_business_id,actor) is distinct from true
 then raise exception 'Checkout unavailable for this owner' using errcode='42501'; end if;
 if p_deposit_revision is null or p_deposit_revision<1 or p_deposit_received is null or p_deposit_received<1
  or p_deposit_method not in ('cash','transfer','pos') or p_deposit_method is null
  or p_payment_method is null or not private.valid_sale_deposit_agreement(p_deposit_agreement)
  or p_deposit_agreement->>'refundPolicy' is distinct from 'per-piece'
 then raise exception 'Review the exact per-piece deposit' using errcode='22023'; end if;
 selection:=private.checkout_bare_crate_selection(p_selection);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
 select not c.empties_deposit_required into optional from public.customers c
  where c.business_id=p_business_id and c.id=p_customer_id for share;
 if not found or optional is null then raise exception 'Customer no longer exists' using errcode='22023'; end if;
 insert into private.deposit_checkout_attempts(transaction_id,business_id,request_id,actor_id,revision,amount,method,
  new_sale_id,optional_checkout,agreement,carrier_selection)
 values(txid_current(),p_business_id,p_request_id,actor,p_deposit_revision,p_deposit_received,p_deposit_method,
  null,optional,p_deposit_agreement,selection);
 reply:=private.save_checkout_with_bare_crates(p_business_id,p_request_id,p_customer_id,p_business_date,
  p_paid,p_lines,p_returned_crates,p_returned_bottles,null,selection,false,p_payment_method);
 saved_id:=(reply->>'id')::uuid;
 select * into receipt from private.sale_deposit_liabilities l
  where l.business_id=p_business_id and l.sale_id=saved_id and l.request_id=p_request_id;
 if not found or (receipt.actor_id,receipt.terms_revision,receipt.amount,receipt.payment_method,
   receipt.optional_checkout,receipt.agreement) is distinct from
  (actor,p_deposit_revision,p_deposit_received,p_deposit_method,optional,p_deposit_agreement)
  or private.checkout_bare_crate_receipt_complete(saved_id,selection) is distinct from true
  or reply->'extraEmptyCrates' is distinct from selection
 then raise exception 'The combined deposit or carrier receipt could not be verified' using errcode='40001'; end if;
 select jsonb_agg(jsonb_build_object('crateTypeId',x->'crateTypeId','pocketCount',x->'pockets','quantity',x->'quantity')
  order by x->>'crateTypeId') into stored_selection
 from jsonb_array_elements(receipt.components) x where x->>'origin'='carry-crate';
 if stored_selection is distinct from (
  select jsonb_agg(jsonb_build_object('crateTypeId',x->'crateTypeId','pocketCount',x->'pocketCount','quantity',x->'quantity')
   order by x->>'crateTypeId') from jsonb_array_elements(selection) x
 ) then raise exception 'The exact carrier deposit components do not match the stock receipt' using errcode='40001'; end if;
 delete from private.deposit_checkout_attempts t where t.transaction_id=txid_current();
 return reply||jsonb_build_object('deposit',jsonb_build_object('amount',receipt.amount,
  'method',receipt.payment_method,'agreement',receipt.agreement));
end $combined$;
revoke all on function public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(
 uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)
 from public,anon,authenticated,service_role;
-- No authenticated execute grant. Exact returns and recovery must be integrated first.

-- Read only: a committed combined receipt must recover even after the
-- customer's current deposit settings or pilot switch changes.
create function public.owner_check_checkout_ordinary_with_bare_crates_and_deposit(
 p_business_id uuid,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $recover$
declare state jsonb; s public.sales%rowtype; b private.checkout_bare_crate_receipts%rowtype;
 l private.sale_deposit_liabilities%rowtype; stored_selection jsonb;
begin
 begin
  state:=public.check_business_sale_request(p_business_id,p_request_id,false);
 exception when insufficient_privilege then
  return jsonb_build_object('status','unknown');
 end;
 if state->>'status' is distinct from 'saved' then return jsonb_build_object('status','unknown'); end if;
 select * into s from public.sales where business_id=p_business_id and request_id=p_request_id
  and id=(state->>'saleId')::uuid and receipt_status='valid';
 if not found or not (s.request_payload ? 'carryCrates' and s.request_payload ? 'carryDeposit') then
  return jsonb_build_object('status','unknown'); end if;
 select * into b from private.checkout_bare_crate_receipts where business_id=p_business_id
  and sale_id=s.id and request_id=p_request_id and customer_id=s.customer_id;
 if not found then return jsonb_build_object('status','unavailable','saleId',s.id); end if;
 select * into l from private.sale_deposit_liabilities where business_id=p_business_id
  and sale_id=s.id and request_id=p_request_id;
 if not found or b.actor_id is distinct from l.actor_id or b.owes_empties
  or b.selection is distinct from s.request_payload->'carryCrates'
  or s.request_payload->'carryDeposit' is distinct from jsonb_build_object(
      'revision',l.terms_revision,'amount',l.amount,'method',l.payment_method,'optional',l.optional_checkout)
  or s.request_payload->'depositAgreement' is distinct from l.agreement
  or private.checkout_bare_crate_paid_terms(s.request_payload,s.paid_amount) is distinct from b.tenders
  or private.checkout_bare_crate_receipt_complete(s.id,b.selection) is distinct from true
 then return jsonb_build_object('status','unavailable','saleId',s.id); end if;
 select jsonb_agg(jsonb_build_object('crateTypeId',x->'crateTypeId','pocketCount',x->'pockets','quantity',x->'quantity')
  order by x->>'crateTypeId') into stored_selection from jsonb_array_elements(l.components) x where x->>'origin'='carry-crate';
 if stored_selection is distinct from (
  select jsonb_agg(jsonb_build_object('crateTypeId',x->'crateTypeId','pocketCount',x->'pocketCount','quantity',x->'quantity')
   order by x->>'crateTypeId') from jsonb_array_elements(b.selection) x
 ) then return jsonb_build_object('status','unavailable','saleId',s.id); end if;
 return jsonb_build_object('status','saved','saleId',s.id,'total',s.total_amount,'paid',s.paid_amount,
  'owing',s.total_amount-s.paid_amount,'extraEmptyCrates',b.selection,'tenders',b.tenders,
  'depositRevision',l.terms_revision,'depositOptional',l.optional_checkout,
  'deposit',jsonb_build_object('amount',l.amount,'method',l.payment_method,'agreement',l.agreement));
end $recover$;
revoke all on function public.owner_check_checkout_ordinary_with_bare_crates_and_deposit(uuid,uuid)
 from public,anon,authenticated,service_role;
