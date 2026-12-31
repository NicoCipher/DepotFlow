begin;

insert into auth.users(id) values
 ('aac00000-0000-4000-8000-000000000001'),
 ('aac00000-0000-4000-8000-000000000002'),
 ('aac00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('aac00000-0000-4000-8000-000000000003');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('aac00000-0000-4000-8000-000000000011','active'),
 ('aac00000-0000-4000-8000-000000000012','active');
insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000001','owner','active'),
 ('aac00000-0000-4000-8000-000000000012','aac00000-0000-4000-8000-000000000002','owner','active');
select set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
insert into public.customers(id,business_id,name,phone) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011','Synthetic customer','08000000001');
update private.business_assortment_setup_gate set enabled=true;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
values('aac00000-0000-4000-8000-000000000031','aac00000-0000-4000-8000-000000000011','Synthetic IB','International Breweries',12,false);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family)
values('aac00000-0000-4000-8000-000000000041','aac00000-0000-4000-8000-000000000011','Synthetic Trophy',12,9300,1000,true,'Synthetic Trophy','aac00000-0000-4000-8000-000000000031','International Breweries');
-- Seed an old balance only in the disposable transaction. Restore its live
-- protection before executing any intake or cross-tenant checks.
alter table public.bottle_obligations disable trigger legacy_scope_business_write;
insert into public.bottle_obligations(customer_id,business_id,bottle_type,quantity) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011','Synthetic Trophy',18);
alter table public.bottle_obligations enable trigger legacy_scope_business_write;

alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(customer_id,business_id,crate_type_id,crate_type,quantity) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011',
  'aac00000-0000-4000-8000-000000000031','Synthetic IB',1);
alter table public.crate_obligations enable trigger legacy_scope_business_write;


-- Append to the rollback-only agreement fixture just after its synthetic
-- old crate and bottle balances are seeded, before any settlement.
do $grants$
begin
  if has_function_privilege('anon','public.preview_checkout_older_empty_balances(uuid,uuid,uuid[],text[])','EXECUTE')
   or has_function_privilege('service_role','public.preview_checkout_older_empty_balances(uuid,uuid,uuid[],text[])','EXECUTE')
   or not has_function_privilege('authenticated','public.preview_checkout_older_empty_balances(uuid,uuid,uuid[],text[])','EXECUTE')
  then raise exception 'Checkout empty-balance preview grants escaped owner scope'; end if;
end;
$grants$;
set local role authenticated;
do $quote$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000021';
  crate constant uuid := 'aac00000-0000-4000-8000-000000000031';
  v_preview jsonb;
begin
  v_preview:=public.preview_checkout_older_empty_balances(depot,customer,array[crate],array['Synthetic Trophy']);
  if v_preview is distinct from jsonb_build_object('depotId',depot,'customerId',customer,'balances',
    jsonb_build_array(
      jsonb_build_object('depotId',depot,'customerId',customer,'kind','bottle','type','Synthetic Trophy','outstanding',18,'reserved',0),
      jsonb_build_object('depotId',depot,'customerId',customer,'kind','crate','type',crate,'outstanding',1,'reserved',0)))
  then raise exception 'Wrong physical pre-sale balances: %',v_preview; end if;
  v_preview:=public.preview_checkout_older_empty_balances(depot,customer,'{}',array['Different Trophy bottle']);
  if v_preview->'balances' is distinct from '[]'::jsonb
  then raise exception 'Quote leaked a type absent from the requested extras'; end if;
  begin
    perform public.preview_checkout_older_empty_balances(depot,crate,array[crate],'{}');
    raise exception 'Quote accepted a non-customer identity' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
  begin
    perform public.preview_checkout_older_empty_balances(depot,customer,array[crate],'{}');
    raise exception 'Another depot owner read the quote' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
end;
$quote$;
reset role;

do $validate_credit$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000021';
  req constant uuid := 'aac00000-0000-4000-8000-000000000071';
  inputs constant jsonb := '[{"kind":"crate","type":"aac00000-0000-4000-8000-000000000031","quantity":1,"expectedOutstanding":1},{"kind":"bottle","type":"Synthetic Trophy","quantity":2,"expectedOutstanding":18}]';
  result jsonb;
begin
  if has_function_privilege('authenticated','private.lock_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)','EXECUTE')
     or has_function_privilege('anon','private.lock_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)','EXECUTE')
     or has_function_privilege('service_role','private.lock_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)','EXECUTE')
  then raise exception 'Private credit validation leaked a client grant'; end if;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
  result:=private.lock_checkout_older_empty_credits(depot,customer,req,inputs);
  if result is distinct from '[{"kind":"bottle","type":"Synthetic Trophy","before":18,"credited":2,"remainingBeforeTodaySale":16},{"kind":"crate","type":"aac00000-0000-4000-8000-000000000031","before":1,"credited":1,"remainingBeforeTodaySale":0}]'::jsonb
  then raise exception 'The locked credit plan was incorrect: %',result; end if;
  begin
    perform private.lock_checkout_older_empty_credits(depot,customer,req,jsonb_set(inputs,'{1,expectedOutstanding}','17'));
    raise exception 'Stale balance passed' using errcode='PT130';
  exception when serialization_failure then null;
  end;
  begin
    perform private.lock_checkout_older_empty_credits(depot,customer,req,inputs||inputs);
    raise exception 'Duplicate credits passed' using errcode='PT130';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
  begin
    perform private.lock_checkout_older_empty_credits(depot,customer,req,inputs);
    raise exception 'Other depot validated an owner credit' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
end;
$validate_credit$;

do $unchanged$
begin
  if (select quantity from public.crate_obligations where customer_id='aac00000-0000-4000-8000-000000000021')<>1
    or (select quantity from public.bottle_obligations where customer_id='aac00000-0000-4000-8000-000000000021')<>18
    or exists(select from public.empty_crate_stock where business_id='aac00000-0000-4000-8000-000000000011')
    or exists(select from public.empty_bottle_stock where business_id='aac00000-0000-4000-8000-000000000011')
  then raise exception 'Preview changed balances or stock'; end if;
end;
$unchanged$;

-- Ledger constraints are tested by the disposable harness as database admin.
-- No browser role is allowed to insert or read these staged lines.
insert into public.business_profiles(business_id,name) values ('aac00000-0000-4000-8000-000000000011','Synthetic Depot');
alter table public.sales disable trigger legacy_scope_business_write;
insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,receipt_status,request_id)
values('aac00000-0000-4000-8000-000000000081','aac00000-0000-4000-8000-000000000011',
 'aac00000-0000-4000-8000-000000000021',100,100,current_date,'valid','aac00000-0000-4000-8000-000000000082');
set constraints all immediate;
alter table public.sales enable trigger legacy_scope_business_write;

do $receipt$
declare
  b constant uuid := 'aac00000-0000-4000-8000-000000000011';
  sale constant uuid := 'aac00000-0000-4000-8000-000000000081';
  actor constant uuid := 'aac00000-0000-4000-8000-000000000001';
begin
  if has_table_privilege('authenticated','private.checkout_extra_empty_receipt_lines','INSERT')
    or has_table_privilege('authenticated','private.checkout_extra_empty_receipt_lines','SELECT')
    or has_table_privilege('anon','private.checkout_extra_empty_receipt_lines','SELECT')
    or has_table_privilege('service_role','private.checkout_extra_empty_receipt_lines','INSERT')
  then raise exception 'Receipt table leaked client access'; end if;
  insert into private.checkout_extra_empty_receipt_lines
    (business_id,sale_id,actor_id,kind,physical_type,disposition,quantity,previous_owed,remaining_before_sale)
  values
    (b,sale,actor,'bottle','Synthetic Trophy','hold',2,null,null),
    (b,sale,actor,'crate','aac00000-0000-4000-8000-000000000031','older_debt',1,1,0);
  begin
    insert into private.checkout_extra_empty_receipt_lines
    values ('aac00000-0000-4000-8000-000000000012',sale,actor,'bottle','Synthetic Trophy','unallocated',1,null,null);
    raise exception 'Other depot linked receipt to this sale' using errcode='PT130';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into private.checkout_extra_empty_receipt_lines
    values (b,sale,actor,'bottle','Synthetic Trophy','unallocated',1,1,0);
    raise exception 'Unallocated bottles carried a credit' using errcode='PT130';
  exception when check_violation then null;
  end;
  begin
    insert into private.checkout_extra_empty_receipt_lines
    values (b,sale,actor,'bottle','Synthetic Trophy','older_debt',2,18,18);
    raise exception 'Older credit carried an inconsistent past balance' using errcode='PT130';
  exception when check_violation then null;
  end;
  begin
    update private.checkout_extra_empty_receipt_lines set quantity=3 where business_id=b and sale_id=sale;
    raise exception 'Receipt line was mutable' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Saved empty-return receipt lines are immutable' then raise; end if;
  end;
  begin
    delete from private.checkout_extra_empty_receipt_lines where business_id=b and sale_id=sale;
    raise exception 'Receipt line was deletable' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Saved empty-return receipt lines are immutable' then raise; end if;
  end;
  if (select count(*) from private.checkout_extra_empty_receipt_lines where business_id=b and sale_id=sale)<>2
    or (select sum(quantity) from public.crate_obligations where business_id=b)<>1
    or (select sum(quantity) from public.bottle_obligations where business_id=b)<>18
  then raise exception 'Receipt test changed stock or debt'; end if;
end;
$receipt$;

do $require_receipt$
declare
  b constant uuid := 'aac00000-0000-4000-8000-000000000011';
  c constant uuid := 'aac00000-0000-4000-8000-000000000021';
  actor constant uuid := 'aac00000-0000-4000-8000-000000000001';
  req constant uuid := 'aac00000-0000-4000-8000-000000000082';
  missing_sale constant uuid := 'aac00000-0000-4000-8000-000000000083';
  exact constant jsonb := '[{"kind":"crate","type":"aac00000-0000-4000-8000-000000000031","before":1,"credited":1,"remainingBeforeTodaySale":0}]';
begin
  if has_table_privilege('authenticated','private.checkout_older_empty_credit_intents','INSERT')
    or has_table_privilege('anon','private.checkout_older_empty_credit_intents','SELECT')
    or has_table_privilege('service_role','private.checkout_older_empty_credit_intents','INSERT')
  then raise exception 'Intent compartment leaked client access'; end if;
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  begin
    insert into private.checkout_older_empty_credit_intents values(b,missing_sale,c,actor,exact);
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    raise exception 'A credit intent survived without a matching sale' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Empty credits require the same saved checkout' then raise; end if;
  end;
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  begin
    insert into private.checkout_older_empty_credit_intents
    values(b,req,c,actor,jsonb_set(exact,'{0,credited}','2'));
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    raise exception 'Incorrect credit matched the sale receipt' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Empty credits do not match the saved checkout receipt' then raise; end if;
  end;
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  insert into private.checkout_older_empty_credit_intents values(b,req,c,actor,exact);
  set constraints private.require_checkout_older_empty_credit_receipt immediate;
  if (select count(*) from private.checkout_older_empty_credit_intents)<>1
  then raise exception 'Only the intent with a matching immutable receipt should survive'; end if;
end;
$require_receipt$;

do $apply_credit$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000021';
  unsaved constant uuid := 'aac00000-0000-4000-8000-000000000091';
  inputs constant jsonb := '[{"kind":"crate","type":"aac00000-0000-4000-8000-000000000031","quantity":1,"expectedOutstanding":1},{"kind":"bottle","type":"Synthetic Trophy","quantity":2,"expectedOutstanding":18}]';
begin
  if has_function_privilege('authenticated','private.apply_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)','EXECUTE')
    or has_table_privilege('authenticated','private.checkout_older_empty_credit_context','INSERT')
    or has_function_privilege('service_role','private.apply_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)','EXECUTE')
  then raise exception 'Checkout credit leaked client access'; end if;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  begin
    perform private.apply_checkout_older_empty_credits(depot,customer,unsaved,inputs);
    if (select quantity from public.crate_obligations where business_id=depot and customer_id=customer)<>0
       or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>16
       or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id='aac00000-0000-4000-8000-000000000031') is distinct from 1
       or (select quantity from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Trophy') is distinct from 2
       or exists(select from private.checkout_older_empty_credit_context)
    then raise exception 'Exact credit did not reduce the two locked balances and post depot empty stock'; end if;
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    raise exception 'Real obligations changed without the matching sale' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Empty credits require the same saved checkout' then raise; end if;
  end;
  if (select quantity from public.crate_obligations where business_id=depot and customer_id=customer)<>1
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>18
    or exists(select from public.empty_crate_stock where business_id=depot)
    or exists(select from public.empty_bottle_stock where business_id=depot)
    or exists(select from private.checkout_older_empty_credit_intents where request_id=unsaved)
    or exists(select from private.checkout_older_empty_credit_context)
  then raise exception 'No-sale rollback failed to preserve stock, debt or context'; end if;
end;
$apply_credit$;

-- Compose the real private credit updater, a synthetic parent sale, and the
-- canonical receipt attachment in one test transaction.
alter table public.sales disable trigger legacy_scope_business_write;
do $attach_receipt$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000021';
  req constant uuid := 'aac00000-0000-4000-8000-000000000092';
  sale constant uuid := 'aac00000-0000-4000-8000-000000000093';
  inputs constant jsonb := '[{"kind":"crate","type":"aac00000-0000-4000-8000-000000000031","quantity":1,"expectedOutstanding":1},{"kind":"bottle","type":"Synthetic Trophy","quantity":2,"expectedOutstanding":18}]';
begin
  if has_function_privilege('authenticated','private.attach_checkout_older_empty_credit_receipt(uuid,uuid,uuid,uuid)','EXECUTE')
     or has_function_privilege('service_role','private.attach_checkout_older_empty_credit_receipt(uuid,uuid,uuid,uuid)','EXECUTE')
  then raise exception 'Attachment leaked client access'; end if;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  perform private.apply_checkout_older_empty_credits(depot,customer,req,inputs);
  insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,receipt_status,request_id)
    values(sale,depot,customer,100,100,current_date,'valid',req);
  begin
    perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,customer);
    raise exception 'Attachment accepted the wrong sale identity' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
  perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,sale);
  perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,sale);
  set constraints private.require_checkout_older_empty_credit_receipt immediate;
  begin
    perform private.apply_checkout_older_empty_credits(depot,customer,req,inputs);
    raise exception 'Same sale request reapplied an older credit' using errcode='PT130';
  exception when serialization_failure then null; end;
  if (select count(*) from private.checkout_extra_empty_receipt_lines where sale_id=sale and business_id=depot)<>2
    or (select quantity from public.crate_obligations where business_id=depot and customer_id=customer)<>0
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>16
    or exists(select from private.checkout_older_empty_credit_context)
    or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id='aac00000-0000-4000-8000-000000000031') is distinct from 1
    or (select quantity from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Trophy') is distinct from 2
  then raise exception 'Older credits were not attached and posted to empty stock exactly once'; end if;
end;
$attach_receipt$;
set constraints all immediate;
alter table public.sales enable trigger legacy_scope_business_write;

-- Exercise the installed checkout writer (not a fabricated parent sale)
-- in the same rollback-only transaction as the candidate older credit.
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.stock(product_id,total_bottles,business_id)
 values('aac00000-0000-4000-8000-000000000041',40,'aac00000-0000-4000-8000-000000000011');
alter table public.stock enable trigger legacy_scope_business_write;
do $real_checkout$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000021';
  actor constant uuid := 'aac00000-0000-4000-8000-000000000001';
  req constant uuid := 'aac00000-0000-4000-8000-000000000095';
  product constant uuid := 'aac00000-0000-4000-8000-000000000041';
  credit constant jsonb := '[{"kind":"bottle","type":"Synthetic Trophy","quantity":2,"expectedOutstanding":16}]';
  terms constant jsonb := '{"currentReturns":{"crates":[],"bottles":[]},"held":[{"kind":"bottle","type":"Synthetic Trophy","quantity":1,"disposition":"hold"}],"credits":[{"kind":"bottle","type":"Synthetic Trophy","quantity":2,"expectedOutstanding":16}]}';
  v_date date := (now() at time zone 'Africa/Lagos')::date;
  v_sale uuid;
  v_receipt jsonb;
  v_lines jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  -- Local prefix tests do not yet have the scoped pilot; hosted disposable
  -- release rehearsal does. Never widen the historical gate on that baseline.
  if to_regclass('private.full_checkout_pilot') is not null then
    execute 'update private.full_checkout_pilot set business_id=$1,enabled=true where singleton' using depot;
  else
    update private.business_sales_gate set enabled=true where singleton;
  end if;
  update private.business_selection_gate set enabled=true where singleton;
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  set constraints private.require_checkout_extra_empty_input_sale deferred;
  select jsonb_build_array(jsonb_build_object(
    'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',2),
    'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,
      'quarter',p.quarter_crate_price,'bottle',p.bottle_price,'size',p.bottles_per_crate,
      'crate',p.crate_type_id,'returnable',p.bottles_returnable,'bottleType',p.bottle_type,'stock',40),
    'returnedCrates',0,'returnedBottles',0)) into v_lines from public.products p where p.id=product;
  -- The immutable request approved one old bottle, while the internally
  -- attached receipt shows two. Checking both records independently
  -- is not enough unless their exact physical credits agree.
  begin
    perform private.reserve_checkout_extra_empty_input(
      depot,customer,req,jsonb_set(terms,'{credits,0,quantity}','1'));
    perform private.apply_checkout_older_empty_credits(depot,customer,req,credit);
    v_receipt:=private.save_business_sale_v2(depot,req,customer,v_date,2000,'cash',v_lines,'[]','[]');
    v_sale:=(v_receipt->>'id')::uuid;
    perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,v_sale);
    perform private.attach_checkout_held_empty_receipt(depot,customer,req,v_sale);
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    raise exception 'Different older credit passed the reviewed checkout guard' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Older credits do not match the reviewed checkout' then raise; end if;
  end;
  if exists(select from private.checkout_extra_empty_request_inputs where business_id=depot and request_id=req)
    or exists(select from private.checkout_older_empty_credit_intents where business_id=depot and request_id=req)
    or exists(select from public.sales where business_id=depot and request_id=req)
    or exists(select from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=v_sale)
    or (select total_bottles from public.stock where business_id=depot and product_id=product)<>40
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>16
  then raise exception 'Rejected credit mismatch changed a sale, receipt, stock or customer balance'; end if;
  -- A reviewed current-sale return is part of the same frozen inputs.
  -- A held receipt must not make that bottle silently disappear from
  -- today's recorded returns or today's newly created obligation.
  begin
    perform private.reserve_checkout_extra_empty_input(depot,customer,req,
      jsonb_set(terms,'{currentReturns,bottles}','[{"bottleType":"Synthetic Trophy","quantity":1}]'));
    perform private.apply_checkout_older_empty_credits(depot,customer,req,credit);
    v_receipt:=private.save_business_sale_v2(depot,req,customer,v_date,2000,'cash',v_lines,'[]','[]');
    v_sale:=(v_receipt->>'id')::uuid;
    perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,v_sale);
    perform private.attach_checkout_held_empty_receipt(depot,customer,req,v_sale);
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    raise exception 'Missing current-sale return passed the reviewed checkout guard' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Current returns do not match the reviewed checkout' then raise; end if;
  end;
  if exists(select from public.sales where business_id=depot and request_id=req)
    or (select total_bottles from public.stock where business_id=depot and product_id=product)<>40
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>16
  then raise exception 'Rejected current return mismatch changed stock or debt'; end if;
  begin
    perform private.reserve_checkout_extra_empty_input(depot,customer,req,
      jsonb_set(terms,'{currentReturns,bottles}','[{"bottleType":"Synthetic Trophy","quantity":1}]'));
    perform private.apply_checkout_older_empty_credits(depot,customer,req,credit);
    v_receipt:=private.save_business_sale_v2(depot,req,customer,v_date,2000,'cash',
      jsonb_set(v_lines,'{0,returnedBottles}','1'),'[]','[{"bottleType":"Synthetic Trophy","quantity":1}]');
    v_sale:=(v_receipt->>'id')::uuid;
    perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,v_sale);
    perform private.attach_checkout_held_empty_receipt(depot,customer,req,v_sale);
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    if (select quantity from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Trophy') is distinct from 5
      or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer) is distinct from 15
    then raise exception 'Verified current return and older credit stock were not kept separate from held items'; end if;
    raise exception 'Rollback verified positive fixture' using errcode='PT131';
  exception when sqlstate 'PT131' then null;
  end;
  if private.reserve_checkout_extra_empty_input(depot,customer,req,terms)<>'reserved'
  then raise exception 'First request was not reserved'; end if;
  perform private.apply_checkout_older_empty_credits(depot,customer,req,credit);
  if (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>14
  then raise exception 'The older credit did not reduce the previous 16 bottles first'; end if;
  v_receipt:=private.save_business_sale_v2(depot,req,customer,v_date,2000,'cash',v_lines,'[]','[]');
  v_sale:=(v_receipt->>'id')::uuid;
  perform private.attach_checkout_older_empty_credit_receipt(depot,customer,req,v_sale);
  set constraints private.require_checkout_older_empty_credit_receipt immediate;
  begin
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    raise exception 'Sale passed without its held bottle receipt' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Held returns do not match the saved checkout receipt' then raise; end if;
  end;
  perform private.attach_checkout_held_empty_receipt(depot,customer,req,v_sale);
  perform private.attach_checkout_held_empty_receipt(depot,customer,req,v_sale);
  set constraints private.require_checkout_extra_empty_input_sale immediate;
  if private.reserve_checkout_extra_empty_input(depot,customer,req,terms)<>'recorded'
  then raise exception 'Exact retry did not identify the already recorded sale'; end if;
  begin
    perform private.reserve_checkout_extra_empty_input(depot,customer,req,jsonb_set(terms,'{credits,0,quantity}','1'));
    raise exception 'Changed physical credit reused a saved request' using errcode='PT130';
  exception when invalid_parameter_value then null; end;
  begin
    perform private.reserve_checkout_extra_empty_input(depot,customer,'aac00000-0000-4000-8000-000000000099',terms);
    raise exception 'A new envelope persisted without a sale' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'Extra returns require the same saved checkout' then raise; end if;
  end;
  if v_sale is null or v_receipt->>'total'<>'2000'
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer)<>16
    or (select total_bottles from public.stock where product_id=product and business_id=depot)<>38
    or (select count(*) from public.stock_movements where sale_id=v_sale and business_id=depot)<>1
    or (select count(*) from private.checkout_extra_empty_receipt_lines
         where sale_id=v_sale and business_id=depot and disposition='older_debt'
           and previous_owed=16 and quantity=2 and remaining_before_sale=14)<>1
    or (select count(*) from private.checkout_extra_empty_receipt_lines
         where sale_id=v_sale and business_id=depot and disposition='hold'
           and previous_owed is null and quantity=1)<>1
    or (select quantity from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Trophy') is distinct from 4
    or (select count(*) from public.empty_bottle_stock where business_id=depot)<>1
  then raise exception 'Previous bottles and today''s sale did not compose atomically: %',v_receipt; end if;
end;
$real_checkout$;

-- #130 acceptance: two incompatible NB bottles and one NB crate are
-- physically received on a two-bottle IB sale. A crate can explicitly
-- clear the older same-type crate, or remain unallocated. The mismatched
-- bottles are held in either case and never offset today's IB obligation.
insert into public.customers(id,business_id,name,phone) values
 ('aac00000-0000-4000-8000-000000000061','aac00000-0000-4000-8000-000000000011','Older crate customer','08000000061'),
 ('aac00000-0000-4000-8000-000000000062','aac00000-0000-4000-8000-000000000011','Unallocated crate customer','08000000062');
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
 values('aac00000-0000-4000-8000-000000000032','aac00000-0000-4000-8000-000000000011','Synthetic NB','Nigerian Breweries',12,false);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family)
 values
 ('aac00000-0000-4000-8000-000000000042','aac00000-0000-4000-8000-000000000011','Synthetic Goldberg',12,9000,1000,true,'Synthetic Goldberg','aac00000-0000-4000-8000-000000000032','Nigerian Breweries'),
 ('aac00000-0000-4000-8000-000000000043','aac00000-0000-4000-8000-000000000011','Synthetic Castle Lite',12,12000,1000,true,'Synthetic Castle Lite','aac00000-0000-4000-8000-000000000031','International Breweries');
alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(customer_id,business_id,crate_type_id,crate_type,quantity)
 select c,'aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000032','Synthetic NB',1
 from unnest(array['aac00000-0000-4000-8000-000000000061','aac00000-0000-4000-8000-000000000062']::uuid[]) c;
alter table public.crate_obligations enable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.stock(product_id,total_bottles,business_id)
 values('aac00000-0000-4000-8000-000000000043',12,'aac00000-0000-4000-8000-000000000011');
alter table public.stock enable trigger legacy_scope_business_write;
-- Fixture-only composition: exercise one transaction through the existing
-- staged private writer, while keeping a stable native fixture signature.
create function pg_temp.compose_extra_return_checkout(
 p_depot uuid,p_customer uuid,p_request uuid,p_date date,p_paid numeric,
 p_lines jsonb,p_reviewed jsonb,p_tenders jsonb default null,
 p_opening integer default null,p_revision bigint default null
) returns jsonb language sql as $compose$
  select private.save_checkout_with_extra_empties(p_depot,p_customer,p_request,p_date,p_paid,
    case when p_tenders is null then 'cash' else 'mixed' end,
    p_lines,p_reviewed,p_tenders,p_opening,
    case when p_opening is not null then 300 end,case when p_opening is not null then 'pos' end,
    p_revision,case when p_revision is not null then 200 end,
    case when p_revision is not null then 'transfer' end)
$compose$;
do $exact_mixed_returns$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  crate constant uuid := 'aac00000-0000-4000-8000-000000000032';
  castle constant uuid := 'aac00000-0000-4000-8000-000000000043';
  actor constant uuid := 'aac00000-0000-4000-8000-000000000001';
  today date := (now() at time zone 'Africa/Lagos')::date;
  fixture record;
  reviewed jsonb;
  held jsonb;
  credits jsonb;
  lines jsonb;
  receipt jsonb;
  v_mixed_sale uuid;
  stock_before integer;
  tenders jsonb;
  replay jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  for fixture in select * from (values
    ('aac00000-0000-4000-8000-000000000061'::uuid,'aac00000-0000-4000-8000-000000000063'::uuid,true),
    ('aac00000-0000-4000-8000-000000000062'::uuid,'aac00000-0000-4000-8000-000000000064'::uuid,false)
  ) as f(customer,request,credit_crate)
  loop
    held := '[{"kind":"bottle","type":"Synthetic Goldberg","quantity":2,"disposition":"hold"}]'::jsonb;
    credits := '[]'::jsonb;
    if fixture.credit_crate then
      credits := jsonb_build_array(jsonb_build_object('kind','crate','type',crate,'quantity',1,'expectedOutstanding',1));
    else
      held := held || jsonb_build_array(jsonb_build_object('kind','crate','type',crate,'quantity',1,'disposition','unallocated'));
    end if;
    reviewed := jsonb_build_object('held',held,'credits',credits,'currentReturns','{"crates":[],"bottles":[]}'::jsonb);
    select total_bottles into strict stock_before from public.stock where business_id=depot and product_id=castle;
    select jsonb_build_array(jsonb_build_object(
       'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',2),
       'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
         'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
         'bottleType',p.bottle_type,'stock',stock_before),
       'returnedCrates',0,'returnedBottles',0)) into lines from public.products p where p.id=castle;
    set constraints private.require_checkout_older_empty_credit_receipt deferred;
    set constraints private.require_checkout_extra_empty_input_sale deferred;
    tenders := case when fixture.credit_crate then '[{"method":"cash","amount":700},{"method":"transfer","amount":1300}]'::jsonb else null end;
    if fixture.credit_crate then
      if not exists(select from private.checkout_extra_empty_pilot where singleton and not enabled and business_id is null)
      then raise exception 'Extra-empty checkout did not install paused and unassigned'; end if;
      begin
        perform pg_temp.compose_extra_return_checkout(depot,fixture.customer,fixture.request,today,2000,lines,reviewed,tenders);
        raise exception 'Ordinary enrollment unexpectedly activated extra returns' using errcode='PT130';
      exception when insufficient_privilege then
        if sqlerrm<>'Extra-empty checkout is not enrolled' then raise; end if;
      end;
      if exists(select from private.checkout_extra_empty_request_inputs where business_id=depot and request_id=fixture.request)
         or (select quantity from public.crate_obligations where business_id=depot and customer_id=fixture.customer and crate_type_id=crate) is distinct from 1
         or (select total_bottles from public.stock where business_id=depot and product_id=castle) is distinct from stock_before
      then raise exception 'Unenrolled extra checkout changed a request, stock or crate debt'; end if;
      update private.checkout_extra_empty_pilot set enabled=true,business_id=depot where singleton;
    end if;
    receipt := pg_temp.compose_extra_return_checkout(depot,fixture.customer,fixture.request,today,2000,lines,reviewed,tenders);
    v_mixed_sale := (receipt->>'id')::uuid;
    set constraints private.require_checkout_older_empty_credit_receipt immediate;
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    replay := pg_temp.compose_extra_return_checkout(depot,fixture.customer,fixture.request,today,2000,lines,reviewed,tenders);
    begin
      perform pg_temp.compose_extra_return_checkout(depot,fixture.customer,fixture.request,today,1900,lines,reviewed,
        case when tenders is null then null else '[{"method":"cash","amount":700},{"method":"transfer","amount":1200}]'::jsonb end);
      raise exception 'Changed tender reused a saved extra-return request' using errcode='PT130';
    exception when invalid_parameter_value then null;
    end;
    if replay is distinct from receipt
       or (select count(*) from public.sale_tender_legs l join public.sales s on s.id=l.sale_id where l.sale_id=v_mixed_sale and s.business_id=depot)
          <> (case when tenders is null then 0 else 2 end)
       or (select count(*) from public.sales s where s.business_id=depot and s.request_id=fixture.request)<>1
       or (select total_bottles from public.stock where business_id=depot and product_id=castle)<>stock_before-2
       or (select quantity from public.crate_obligations where business_id=depot and customer_id=fixture.customer and crate_type_id=crate)
          is distinct from (case when fixture.credit_crate then 0 else 1 end)
       or not exists(select from public.bottle_obligations where business_id=depot and customer_id=fixture.customer
           and bottle_type='Synthetic Castle Lite' and quantity=2)
       or exists(select from public.bottle_obligations where business_id=depot and customer_id=fixture.customer
           and bottle_type='Synthetic Goldberg' and quantity<>0)
       or (select count(*) from private.checkout_extra_empty_receipt_lines r where r.business_id=depot and r.sale_id=v_mixed_sale)<>2
       or not exists(select from private.checkout_extra_empty_receipt_lines r where r.business_id=depot and r.sale_id=v_mixed_sale
           and r.kind='bottle' and r.physical_type='Synthetic Goldberg' and r.disposition='hold' and r.quantity=2)
       or not exists(select from private.checkout_extra_empty_receipt_lines r where r.business_id=depot and r.sale_id=v_mixed_sale
           and r.kind='crate' and r.physical_type=crate::text and r.quantity=1
           and r.disposition=(case when fixture.credit_crate then 'older_debt' else 'unallocated' end))
       or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=crate) is distinct from 1
       or exists(select from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Goldberg')
    then raise exception 'Mixed-return test did not preserve exact held bottles, today debt and the explicit older crate choice'; end if;
  end loop;
  update private.full_checkout_pilot set enabled=false where singleton;
  if not public.check_business_deposit_sale_request(depot,'aac00000-0000-4000-8000-000000000063',p_close=>false)
    @> '{"status":"saved","paid":2000}'::jsonb
  then raise exception 'Pausing writes blocked read-only recovery of the split extra-return sale'; end if;
  begin
    perform pg_temp.compose_extra_return_checkout(depot,'aac00000-0000-4000-8000-000000000062',
      'aac00000-0000-4000-8000-000000000065',today,2000,lines,reviewed);
    raise exception 'Paused extra-return composer accepted a new sale' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
  raise notice 'Verified exact mixed empties: held Goldberg, Castle Lite owed, and NB crate credited or unallocated';
end;
$exact_mixed_returns$;

-- Even a depot owner cannot call the private helper directly from the API.
do $extra_recovery_acl$
begin
 if exists (
  select from unnest(array['anon','authenticated','service_role']) role_name
  where has_table_privilege(role_name,'private.checkout_extra_empty_pilot','SELECT,INSERT,UPDATE,DELETE')
     or has_function_privilege(role_name,'private.check_checkout_extra_empty_receipt(uuid,uuid,boolean)','execute')
     or has_function_privilege(role_name,'private.save_checkout_with_extra_empties(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,bigint,integer,text)','execute')
     or has_function_privilege(role_name,'private.assert_checkout_extra_empty_receipt(private.checkout_extra_empty_request_inputs,uuid)','execute')
 ) then raise exception 'Staged extra checkout helpers acquired direct API grants'; end if;
 if has_function_privilege('anon','public.check_business_extra_empties_sale_request(uuid,uuid)','execute')
    or has_function_privilege('service_role','public.check_business_extra_empties_sale_request(uuid,uuid)','execute')
    or not has_function_privilege('authenticated','public.check_business_extra_empties_sale_request(uuid,uuid)','execute')
 then raise exception 'Owner status read ACL is incorrect'; end if;
end;
$extra_recovery_acl$;

-- Rolled-back fixture for the money compartments on the same physical return.
savepoint extra_recovery_cases;
do $combined_extra$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  customer constant uuid := 'aac00000-0000-4000-8000-000000000071';
  req constant uuid := 'aac00000-0000-4000-8000-000000000073';
  crate constant uuid := 'aac00000-0000-4000-8000-000000000032';
  castle constant uuid := 'aac00000-0000-4000-8000-000000000043';
  actor constant uuid := 'aac00000-0000-4000-8000-000000000001';
  today date := (now() at time zone 'Africa/Lagos')::date;
  reviewed jsonb; receipt jsonb; lines jsonb; rev bigint; stock_before integer;
  closed_req constant uuid := 'aac00000-0000-4000-8000-000000000074';
  ordinary_req constant uuid := 'aac00000-0000-4000-8000-000000000075';
  status jsonb; proof jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  update private.full_checkout_pilot set enabled=true,business_id=depot where singleton;
  insert into public.customers(id,business_id,name,phone,empties_deposit_required)
    values(customer,depot,'Combined fixture','08000000071',true);
  alter table public.money_owed disable trigger legacy_scope_business_write;
  insert into public.money_owed(customer_id,business_id,amount) values(customer,depot,1000);
  alter table public.money_owed enable trigger legacy_scope_business_write;
  alter table public.crate_obligations disable trigger legacy_scope_business_write;
  insert into public.crate_obligations(customer_id,business_id,crate_type_id,crate_type,quantity)
    values(customer,depot,crate,'Synthetic NB',1);
  alter table public.crate_obligations enable trigger legacy_scope_business_write;
  rev := (private.save_owner_depot_deposit_terms(depot,0,100,'[]')->>'revision')::bigint;
  reviewed := jsonb_build_object('held','[{"kind":"bottle","type":"Synthetic Goldberg","quantity":2,"disposition":"hold"}]'::jsonb,
    'credits',jsonb_build_array(jsonb_build_object('kind','crate','type',crate,'quantity',1,'expectedOutstanding',1)),
    'currentReturns','{"crates":[],"bottles":[]}'::jsonb);
  select total_bottles into strict stock_before from public.stock where business_id=depot and product_id=castle;
  select jsonb_build_array(jsonb_build_object(
     'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',2),
     'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
       'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
       'bottleType',p.bottle_type,'stock',stock_before),'returnedCrates',0,'returnedBottles',0))
  into lines from public.products p where p.id=castle;
  set constraints private.require_checkout_older_empty_credit_receipt deferred;
  set constraints private.require_checkout_extra_empty_input_sale deferred;
  begin
    perform pg_temp.compose_extra_return_checkout(depot,customer,req,today,2000,lines,reviewed,null,1001,rev);
    raise exception 'Stale old-money review passed' using errcode='PT130';
  exception when serialization_failure then null;
  end;
  if (select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=crate)<>1
     or exists(select from private.checkout_extra_empty_request_inputs where business_id=depot and request_id=req)
  then raise exception 'A failed money review spent the old crate or kept the frozen input'; end if;
  if private.check_checkout_extra_empty_receipt(depot,closed_req,false) is distinct from '{"status":"unknown"}'::jsonb
     or private.check_checkout_extra_empty_receipt(depot,closed_req,true) is distinct from '{"status":"closed"}'::jsonb
  then raise exception 'Expected read-only unknown, then explicitly closed'; end if;
  begin
    perform pg_temp.compose_extra_return_checkout(depot,customer,closed_req,today,2000,lines,reviewed,null,1000,rev);
    raise exception 'Closed request accepted a late special checkout' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'This depot sale request was closed. It cannot be saved.' then raise; end if;
  end;
  if exists(select from public.sales where business_id=depot and request_id=closed_req)
     or exists(select from private.checkout_extra_empty_request_inputs where business_id=depot and request_id=closed_req)
     or exists(select from public.customer_payments where business_id=depot and customer_id=customer)
     or (select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=crate) is distinct from 1
     or (select total_bottles from public.stock where business_id=depot and product_id=castle) is distinct from stock_before
  then raise exception 'Rejected late special checkout changed a balance, stock or request'; end if;
  receipt := pg_temp.compose_extra_return_checkout(depot,customer,req,today,2000,lines,reviewed,null,1000,rev);
  set constraints private.require_checkout_older_empty_credit_receipt immediate;
  set constraints private.require_checkout_extra_empty_input_sale immediate;
  if not receipt @> '{"paid":2000,"account":{"paidOld":300,"oldDebtMethod":"pos","paidSale":2000,"cd":700},"deposit":{"amount":200,"method":"transfer"}}'
     or (select amount from public.money_owed where business_id=depot and customer_id=customer) is distinct from 700
     or (select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=crate) is distinct from 0
     or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=crate) is distinct from 2
     or exists(select from public.empty_bottle_stock where business_id=depot and bottle_type='Synthetic Goldberg')
     or (select total_bottles from public.stock where business_id=depot and product_id=castle) is distinct from stock_before-2
     or (select count(*) from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=(receipt->>'id')::uuid)<>2
     or pg_temp.compose_extra_return_checkout(depot,customer,req,today,2000,lines,reviewed,null,1000,rev) is distinct from receipt
     or (select count(*) from public.customer_payments where business_id=depot and customer_id=customer)<>1
     or (select count(*) from private.sale_deposit_liabilities where business_id=depot and sale_id=(receipt->>'id')::uuid)<>1
  then raise exception 'Combined checkout lost or duplicated a money or empties compartment: %',receipt; end if;
  -- This actual deposit backs both outstanding bottles. A forged ordinary
  -- older-debt credit must not be allowed to consume either of them.
  if not (public.preview_checkout_older_empty_balances(depot,customer,'{}',array['Synthetic Castle Lite'])
      @> '{"balances":[{"kind":"bottle","type":"Synthetic Castle Lite","outstanding":2,"reserved":2}]}'::jsonb)
  then raise exception 'Pre-sale balance did not identify the reserved bottles'; end if;
  begin
    perform private.lock_checkout_older_empty_credits(depot,customer,
      'aac00000-0000-4000-8000-000000000078',
      '[{"kind":"bottle","type":"Synthetic Castle Lite","quantity":1,"expectedOutstanding":2}]'::jsonb);
    raise exception 'Ordinary older credit consumed a deposit-backed bottle' using errcode='PT130';
  exception when serialization_failure then
    if sqlerrm<>'Check the original deposit receipt for these empties' then raise; end if;
  end;
  -- Single-tender refundable shortage deposit without an older money payment
  -- uses the fourth original dispatch path, not a new payment implementation.
  declare
    deposit_req constant uuid := 'aac00000-0000-4000-8000-000000000076';
    deposit_receipt jsonb;
    deposit_lines jsonb := jsonb_set(lines,'{0,expected,stock}',to_jsonb(stock_before-2));
    deposit_terms jsonb := jsonb_set(reviewed,'{credits}','[]');
  begin
    set constraints private.require_checkout_extra_empty_input_sale deferred;
    deposit_receipt := private.save_checkout_with_extra_empties(depot,customer,deposit_req,today,2000,'cash',
      deposit_lines,deposit_terms,null,null,null,null,rev,200,'transfer');
    set constraints private.require_checkout_extra_empty_input_sale immediate;
    if not deposit_receipt @> '{"paid":2000,"deposit":{"amount":200,"method":"transfer"},"extraEmptyDisposition":[{"kind":"bottle","type":"Synthetic Goldberg","quantity":2,"disposition":"hold"}]}'
       or deposit_receipt->'account' is not null and deposit_receipt->'account'<>'null'::jsonb
       or (select count(*) from public.customer_payments where business_id=depot and customer_id=customer)<>1
       or private.save_checkout_with_extra_empties(depot,customer,deposit_req,today,2000,'cash',
            deposit_lines,deposit_terms,null,null,null,null,rev,200,'transfer') is distinct from deposit_receipt
    then raise exception 'Separate shortage deposit replay changed money or held empties'; end if;
  end;
  -- An ordinary saved sale must not be accepted as a richer saved checkout.
  update public.customers set empties_deposit_required=false where id=customer and business_id=depot;
  perform private.save_business_sale_v2(depot,ordinary_req,customer,today,2000,'cash',
    jsonb_set(lines,'{0,expected,stock}',to_jsonb(stock_before-4)),'[]','[]');
  if not public.check_business_deposit_sale_request(depot,ordinary_req,false) @> '{"status":"saved","paid":2000}'
  then raise exception 'Ordinary saved receipt no longer recoverable'; end if;
  begin
    perform private.check_checkout_extra_empty_receipt(depot,ordinary_req,false);
    raise exception 'Ordinary save recovered as special without proof' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'No verified special checkout receipt' then raise; end if;
  end;
  update private.full_checkout_pilot set enabled=false where singleton;
  update private.checkout_extra_empty_pilot set enabled=false where singleton;
  status := private.check_checkout_extra_empty_receipt(depot,req,false);
  proof := jsonb_build_array(jsonb_build_object('kind','bottle','type','Synthetic Goldberg','disposition','hold','quantity',2),
    jsonb_build_object('kind','crate','type',crate,'disposition','older_debt','quantity',1,'previousOwed',1,'remainingBeforeSale',0));
  if not status @> jsonb_build_object('status','saved','saleId',receipt->'id','account',receipt->'account',
       'deposit',receipt->'deposit','extraEmptyDisposition',proof)
     or private.check_checkout_extra_empty_receipt(depot,req,true) is distinct from status
     or exists(select from private.business_sale_request_fences where business_id=depot and request_id=req)
  then raise exception 'Paused recovery did not return the exact original checkout: %',status; end if;
  set local role authenticated;
  if not public.check_business_extra_empties_sale_request(depot,req) @> (
        status||jsonb_build_object('requestKind','extra-empties-v1','businessId',depot,'requestId',req))
     or not public.check_business_extra_empties_sale_request(depot,closed_req) @> '{"status":"closed","requestKind":"extra-empties-v1"}'
     or not public.check_business_extra_empties_sale_request(depot,'aac00000-0000-4000-8000-000000000077') @> '{"status":"unknown","requestKind":"extra-empties-v1"}'
  then raise exception 'Owner could not read the exact versioned receipt and pending states'; end if;
  begin
    perform public.check_business_extra_empties_sale_request(depot,ordinary_req);
    raise exception 'Owner status passed an ordinary receipt without held proof' using errcode='PT130';
  exception when check_violation then
    if sqlerrm<>'No verified special checkout receipt' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
  begin
    perform public.check_business_extra_empties_sale_request(depot,req);
    raise exception 'Other depot could recover this checkout' using errcode='PT130';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if exists(select from private.business_sale_request_fences where business_id=depot
    and request_id='aac00000-0000-4000-8000-000000000077')
  then raise exception 'Read-only owner status fenced an unknown request'; end if;
  raise notice 'Verified extra-empty checkout with separate previous money and shortage deposit';
end;
$combined_extra$;
rollback to extra_recovery_cases;
release extra_recovery_cases;

rollback;
