-- Disposable checkout with no separate ordinary bottle/crate deposit.
begin;
do $paid$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000411';
 rejected constant uuid:='a7300000-0000-4000-9000-000000000412';
 dt date := (pg_catalog.now() at time zone 'Africa/Lagos')::date;
 stock integer; before_standard integer; before_debt numeric; pk uuid;
 lines jsonb; bottles jsonb; terms jsonb; packing jsonb; result jsonb;
 revision bigint;
begin
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash','[]','[]','[]','[]',1,1000,'transfer');
  raise exception 'Unenrolled paid packing accepted' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
  perform private.save_scoped_no_deposit_packing(d,request,customer,dt,2800,'cash','[]','[]','[]','[]');
  raise exception 'Unenrolled no-deposit packing accepted' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if exists(select from public.sales where business_id=d and request_id=request)
 then raise exception 'Disabled packing fell back to ordinary sale'; end if;
 insert into private.packing_checkout_gate(business_id,enabled) values(d,true);
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 -- Existing fixture has ₦8000 per 20 bottles; seven cost ₦2800 wholesale.
 select p.crate_type_id,
  jsonb_build_array(jsonb_build_object(
   'productId',p.id,'mode','wholesale','priceVersion','exact-naira10-per-line-v4','quotedTotalKobo','280000',
   'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',7),
   'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
     'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
     'bottleType',p.bottle_type,'stock',stock),'cratesTaken',0,'returnedCrates',0,'returnedBottles',7)),
  jsonb_build_array(jsonb_build_object('bottleType',p.bottle_type,'quantity',7))
 into strict pk,lines,bottles from public.products p where p.id=product and p.business_id=d;
 insert into private.packing_bare_crate_stock(business_id,crate_type_id,quantity) values(d,pk,2);
 packing := jsonb_build_array(jsonb_build_object('crateTypeId',pk,'quantity',1));
 revision := (private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 terms := private.save_owner_depot_deposit_terms(d,revision,100,jsonb_build_array(
   jsonb_build_object('crateTypeId',pk,'completeAmount',3000,'crateOnlyAmount',1000)));
 revision := (terms->>'revision')::bigint;
 select count(*) into before_standard from private.sale_deposit_liabilities where business_id=d;
 select amount into before_debt from public.money_owed where business_id=d and customer_id=customer;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash',
    lines,'[]',bottles,packing,revision,1000,'transfer');
  raise exception 'Foreign owner paid packing for this depot' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform private.save_scoped_paid_packing(d,rejected,customer,dt,2800,'cash',
    lines,'[]',bottles,packing,revision,999,'transfer');
  raise exception 'Bad payment amount was accepted' using errcode='PT001';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Packing deposit received does not match%' then raise; end if;
 end;
 if exists(select from public.sales where business_id=d and request_id=rejected)
  or exists(select from private.packing_deposit_receipts where business_id=d and request_id=rejected)
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>2
 then raise exception 'Rejected deposit changed inventory or left a receipt'; end if;

 result:=private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash',
   lines,'[]',bottles,packing,revision,1000,'transfer');
 if not result @> '{"total":2800,"paid":2800,"owing":0,"packingDeposit":{"amount":1000,"method":"transfer"},"packing":[{"quantity":1,"depositTotal":1000}]}'
  or (select count(*) from private.packing_deposit_receipts where business_id=d and request_id=request)<>1
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-7
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>1
 then raise exception 'Paid packing receipt or stock mismatch: %',result; end if;

 perform private.save_owner_depot_deposit_terms(d,revision,100,jsonb_build_array(
   jsonb_build_object('crateTypeId',pk,'completeAmount',3000,'crateOnlyAmount',1200)));
 if private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash',
      lines,'[]',bottles,packing,revision,1000,'transfer') is distinct from result
 then raise exception 'New prices rewrote a saved packing deposit'; end if;
 begin
  perform private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash',
    lines,'[]',bottles,packing,revision,1000,'pos');
  raise exception 'Changed payment method on retry' using errcode='PT001';
 exception when serialization_failure then null; end;
 begin
  perform private.save_named_sale_with_no_deposit_packing(d,request,customer,dt,2800,'cash',
    lines,'[]',bottles,packing);
  raise exception 'Replayed a paid crate as unpaid' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 if (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_standard
    or (select amount from public.money_owed where business_id=d and customer_id=customer) is distinct from before_debt
    or (select count(*) from private.packing_deposit_receipts where business_id=d and request_id=request)<>1
    or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>1
    or has_function_privilege('authenticated','private.save_scoped_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)','execute')
 then raise exception 'Packing polluted old ledgers, deducted twice or broadened permissions'; end if;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 begin
  perform private.save_scoped_paid_packing(d,request,customer,dt,2800,'cash',
    lines,'[]',bottles,packing,revision,1000,'transfer');
  raise exception 'Paused packing reopened a write' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if not private.check_packing_checkout(d,request) @> '{"status":"saved","packingDeposit":{"amount":1000}}'
 then raise exception 'Paused packing lost the original receipt'; end if;
end;
$paid$;
rollback;
