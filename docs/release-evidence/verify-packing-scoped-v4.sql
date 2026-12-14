-- Disposable test only. Uses the selected owner/depot fixtures in the
-- full checkout rehearsal. Does not activate an actual service.
begin;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.products disable trigger record_product_selling_price;
update public.products set full_crate_price=15900 where id='a7300000-0000-4000-9000-000000000041';
alter table public.products enable trigger legacy_scope_business_write;
alter table public.products enable trigger record_product_selling_price;
alter table public.customers disable trigger legacy_scope_business_write;
update public.customers set empties_deposit_required=false where id='a7300000-0000-4000-9000-000000000051';
alter table public.customers enable trigger legacy_scope_business_write;
-- Synthetic-only: the tenant count gate stays unchanged outside this rollback.
update private.business_crate_count_gate set enabled=true where singleton;
do $packing_v4$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 actor constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000405';
 rejected constant uuid:='a7300000-0000-4000-9000-000000000406';
 business_date date := (pg_catalog.now() at time zone 'Africa/Lagos')::date;
 prior_count constant uuid:='a7300000-0000-4000-9000-000000000412';
 zero_probe constant uuid:='a7300000-0000-4000-9000-000000000413';
 ordinary integer; original_count jsonb;
 stock integer;
 movements integer;
 lines jsonb; packing jsonb; result jsonb; token uuid; pack uuid;
begin
 if (select enabled from private.business_sales_gate where singleton)
   or (select enabled from private.business_customer_payment_gate where singleton)
 then raise exception 'Scoped fixture must leave broad gates closed'; end if;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select count(*) into movements from public.stock_movements where business_id=d and product_id=product
  and movement_type='sale';
 select p.crate_type_id, jsonb_build_array(jsonb_build_object(
  'productId',p.id,'mode','wholesale','priceVersion','exact-naira10-per-line-v4','quotedTotalKobo','557000',
  'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',7),
  'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
    'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
    'bottleType',p.bottle_type,'stock',stock),'cratesTaken',0,'returnedCrates',0,'returnedBottles',0))
 into strict pack,lines from public.products p where p.id=product and p.business_id=d;
 -- Before this type is tracked in packing, the ordinary owner flow works.
 perform set_config('request.jwt.claim.sub',actor,true);
 select coalesce((select quantity from public.empty_crate_stock where business_id=d and crate_type_id=pack),0) into ordinary;
 original_count:=public.count_business_empty_crates(d,prior_count,pack,ordinary,ordinary,business_date);
 if original_count->>'quantity' is distinct from ordinary::text then
  raise exception 'Ordinary count before packing failed';
 end if;
 insert into private.packing_bare_crate_stock(business_id,crate_type_id,quantity) values(d,pack,1);
 if public.count_business_empty_crates(d,prior_count,pack,ordinary,ordinary,business_date)
   is distinct from original_count then raise exception 'Prior ordinary receipt did not replay'; end if;
 packing:=jsonb_build_array(jsonb_build_object('crateTypeId',pack,'quantity',1));

 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.save_named_sale_with_no_deposit_packing(d,request,customer,business_date,5570,'cash',lines,'[]','[]',packing);
  raise exception 'Another depot owner saved this sale' using errcode='PT001';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub',actor,true);
 if not public.can_use_exact_depot_checkout(d) then raise exception 'Scoped v4 fixture unavailable'; end if;
 begin
  perform private.save_named_sale_with_no_deposit_packing(d,request,customer,business_date,5570,'cash',
    jsonb_set(lines,'{0,quotedTotalKobo}','"556500"'),'[]','[]',packing);
  raise exception 'Stale quote was accepted' using errcode='PT001';
 exception when invalid_parameter_value then
  if sqlerrm is distinct from 'The sale total changed. Review the sale again.' then raise; end if;
 end;
 if exists(select from public.sales where business_id=d and request_id=request)
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pack)<>1
 then raise exception 'Rejected sale left a sale or deducted packing stock'; end if;

 result:=private.save_named_sale_with_no_deposit_packing(d,request,customer,business_date,5570,'cash',lines,'[]','[]',packing);
 if not result @> '{"total":5570,"paid":5570,"owing":0,"packing":[{"quantity":1,"depositTotal":0}]}'
   or private.save_named_sale_with_no_deposit_packing(d,request,customer,business_date,5570,'cash',lines,'[]','[]',packing)
       is distinct from result
 then raise exception 'Scoped v4 result or immutable replay incorrect: %',result;end if;
 select verification_token into strict token from public.sales where business_id=d and request_id=request;
 if public.verify_receipt(token) is null then raise exception 'Original drink receipt cannot be verified'; end if;

 begin
  perform private.save_named_sale_with_no_deposit_packing(d,rejected,customer,business_date,5570,'cash',
    jsonb_set(lines,'{0,expected,stock}',to_jsonb(stock-7)),'[]','[]',packing);
  raise exception 'Unavailable packing crate sale was accepted' using errcode='PT001';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Not enough verified bare crates%' then raise; end if;
 end;
 if exists(select from public.sales where business_id=d and request_id=rejected)
   or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-7
   or (select count(*) from public.stock_movements where business_id=d and product_id=product
       and movement_type='sale')<>movements+1
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pack)<>0
 then raise exception 'Packing retry or failed sale changed stock unexpectedly'; end if;

 -- A zero bucket stays in the combined path. An outstanding loan can refill
 -- this exact bucket, so switching writers when quantity hits zero is unsafe.
 begin
  perform public.count_business_empty_crates(d,zero_probe,pack,ordinary+1,ordinary,business_date);
  raise exception 'Legacy count reopened when packing hit zero' using errcode='PT023';
 exception when serialization_failure then
  if sqlerrm<>'Review the combined physical crate count' then raise; end if;
 end;
 if public.count_business_empty_crates(d,prior_count,pack,ordinary,ordinary,business_date)
      is distinct from original_count
  or (select count(*) from private.business_empty_crate_counts where business_id=d and request_id=prior_count)<>1
  or exists(select from private.business_empty_crate_counts where business_id=d and request_id=zero_probe)
 then raise exception 'Prior receipt or zero-reserve fence changed'; end if;
end;
$packing_v4$;
-- A verified bare crate must come from somewhere. On the complete schema,
-- seed a synthetic typed count, restore the normal guard, then require the
-- actual candidate to move one crate without changing the physical total.
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
update public.empty_crate_stock set quantity=2
 where business_id='a7300000-0000-4000-9000-000000000001'
   and crate_type_id='a7300000-0000-4000-9000-000000000031';
insert into public.empty_crate_stock(business_id,crate_type_id,quantity)
 select 'a7300000-0000-4000-9000-000000000001'::uuid,'a7300000-0000-4000-9000-000000000031'::uuid,2
 where not exists(select from public.empty_crate_stock
   where business_id='a7300000-0000-4000-9000-000000000001'
     and crate_type_id='a7300000-0000-4000-9000-000000000031');
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
do $packing_source$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 r constant uuid:='a7300000-0000-4000-9000-000000000408';
 old_bare integer;
 old_revision bigint;
 fresh_revision bigint;
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 select quantity into strict old_bare from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 select packing_count_revision into strict old_revision from public.empty_crate_stock where business_id=d and crate_type_id=t;
 -- Model intervening debit and credit to the same stock row. Quantity alone
 -- returns to its earlier value, but each real row write advances its revision.
 update public.empty_crate_stock set quantity=1 where business_id=d and crate_type_id=t;
 update public.empty_crate_stock set quantity=2 where business_id=d and crate_type_id=t;
 begin
  perform private.reclassify_reviewed_packing_bare_crates(d,r,t,2,1,old_revision);
  raise exception 'A restored quantity reused a stale review' using errcode='PT001';
 exception when serialization_failure then null; end;
 if exists(select from private.packing_crate_reclassifications where business_id=d and review_id=r)
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>old_bare
 then raise exception 'Stale review changed stock'; end if;
 select packing_count_revision into strict fresh_revision from public.empty_crate_stock where business_id=d and crate_type_id=t;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform private.reclassify_reviewed_packing_bare_crates(d,r,t,2,1,fresh_revision);
  raise exception 'Wrong owner reclassified stock' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 perform private.reclassify_reviewed_packing_bare_crates(d,r,t,2,1,fresh_revision);
 perform private.reclassify_reviewed_packing_bare_crates(d,r,t,2,1,fresh_revision);
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=t)<>1
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>old_bare+1
   or (select count(*) from private.packing_crate_reclassifications where business_id=d and review_id=r)<>1
 then raise exception 'Typed-to-bare review did not conserve stock or was replayed twice'; end if;
end;
$packing_source$;

do $combined_count$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 r constant uuid:='a7300000-0000-4000-9000-000000000409';
 fresh constant uuid:='a7300000-0000-4000-9000-000000000410';
 day date:=(now() at time zone 'Africa/Lagos')::date;
 o integer; pr integer; orv bigint; prv bigint; result jsonb;
begin
 select quantity,packing_count_revision into strict o,orv from public.empty_crate_stock where business_id=d and crate_type_id=t;
 select quantity,packing_count_revision into strict pr,prv from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 if o<>1 or pr<>1 then raise exception 'Expected one ordinary and one reserved crate'; end if;
 result:=private.count_physical_crates_with_packing(d,r,t,day,3,o,orv,pr,prv);
 if not result @> '{"quantity":2,"totalPhysical":3,"reservedPacking":1}'
   or private.count_physical_crates_with_packing(d,r,t,day,3,o,orv,pr,prv) is distinct from result
 then raise exception 'Combined count did not preserve exact ordinary and packing buckets'; end if;
 begin
  perform private.count_physical_crates_with_packing(d,fresh,t,day,3,o,orv,pr,prv);
  raise exception 'Stale dual count was accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=t)<>2
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>1
   or (select count(*) from private.business_empty_crate_counts where business_id=d and request_id=r)<>1
 then raise exception 'Physical count double-counted or changed reserved stock'; end if;
end;
$combined_count$;

-- New ordinary writes are fenced without changing the owner's RPC grant.
do $legacy_count_fence$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 r constant uuid:='a7300000-0000-4000-9000-000000000411';
 day date:=(now() at time zone 'Africa/Lagos')::date;
begin
 if not pg_catalog.has_function_privilege('authenticated',
   'public.count_business_empty_crates(uuid,uuid,uuid,integer,integer,date)','EXECUTE')
  or pg_catalog.has_table_privilege('authenticated','private.combined_crate_count_context','INSERT')
  or pg_catalog.has_table_privilege('service_role','private.combined_crate_count_context','INSERT')
 then raise exception 'Ordinary count or private authority ACL drift'; end if;
 begin
  perform public.count_business_empty_crates(d,r,t,3,2,day);
  raise exception 'Legacy count double-counted the reserved crate' using errcode='PT022';
 exception when serialization_failure then
  if sqlerrm<>'Review the combined physical crate count' then raise; end if;
 end;
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=t) is distinct from 2
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t) is distinct from 1
  or exists(select from private.business_empty_crate_counts where business_id=d and request_id=r)
  or exists(select from private.combined_crate_count_context)
 then raise exception 'Refused count changed stock, receipt, or left writer authority'; end if;
end;
$legacy_count_fence$;

-- Both #403 recovery branches need this same projection. Read it here after
-- a later reviewed recount so current stock cannot masquerade as a receipt.
do $count_receipt_projection$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 first constant uuid:='a7300000-0000-4000-9000-000000000409';
 ordinary_first constant uuid:='a7300000-0000-4000-9000-000000000412';
 later constant uuid:='a7300000-0000-4000-9000-000000000414';
 day date:=(now() at time zone 'Africa/Lagos')::date;
 o integer; pr integer; orv bigint; prv bigint; saved jsonb;
begin
 select quantity,packing_count_revision into strict o,orv from public.empty_crate_stock where business_id=d and crate_type_id=t;
 select quantity,packing_count_revision into strict pr,prv from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 perform private.count_physical_crates_with_packing(d,later,t,day,5,o,orv,pr,prv);
 select private.project_recorded_crate_count(e) into strict saved from private.business_empty_crate_counts e
  where e.business_id=d and e.request_id=first;
 if not saved @> '{"status":"recorded","quantity":2,"totalPhysical":3,"reservedPacking":1}'
  or saved->>'businessDate' is distinct from day::text or saved->>'requestId' is distinct from first::text
 then raise exception 'Combined history lost the original date or packing split'; end if;
 select private.project_recorded_crate_count(e) into strict saved from private.business_empty_crate_counts e
  where e.business_id=d and e.request_id=ordinary_first;
 if saved ? 'totalPhysical' or saved ? 'reservedPacking'
  or saved->>'businessDate' is distinct from day::text
 then raise exception 'Earlier ordinary receipt shape changed'; end if;
 if pg_catalog.has_function_privilege('authenticated',
   'private.project_recorded_crate_count(private.business_empty_crate_counts)','EXECUTE')
 then raise exception 'Internal projection was exposed'; end if;
end;
$count_receipt_projection$;
rollback;
