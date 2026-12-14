-- Disposable fixture: split payment and prior debt with no packing deposit.
begin;
alter table public.customers disable trigger legacy_scope_business_write;
update public.customers set empties_deposit_required=false where id='a7300000-0000-4000-9000-000000000051';
alter table public.customers enable trigger legacy_scope_business_write;
do $combined$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000461';
 rejected constant uuid:='a7300000-0000-4000-9000-000000000462';
 dt date := (pg_catalog.now() at time zone 'Africa/Lagos')::date;
 stock integer; before_crates integer; before_debt integer; before_payments integer; pk uuid;
 legs constant jsonb:='[{"method":"cash","amount":1000},{"method":"transfer","amount":1500}]';
 lines jsonb; bottles jsonb;  packing jsonb; result jsonb; sale uuid;
begin
 insert into private.packing_checkout_gate(business_id,enabled) values(d,true);
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 perform set_config('request.jwt.claim.sub',owner,true);
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select p.crate_type_id,
  jsonb_build_array(jsonb_build_object(
   'productId',p.id,'mode','wholesale','priceVersion','exact-naira10-per-line-v4','quotedTotalKobo','280000',
   'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',7),
   'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
     'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
     'bottleType',p.bottle_type,'stock',stock),'cratesTaken',0,'returnedCrates',0,'returnedBottles',4)),
  jsonb_build_array(jsonb_build_object('bottleType',p.bottle_type,'quantity',4))
 into strict pk,lines,bottles from public.products p where p.id=product and p.business_id=d;
 select quantity into strict before_crates from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk;
 select amount into strict before_debt from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into before_payments from public.customer_payments where business_id=d and customer_id=customer;
 packing:=jsonb_build_array(jsonb_build_object('crateTypeId',pk,'quantity',1));

 begin
  perform private.save_scoped_no_deposit_packing(d,rejected,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,null,null,null,legs,before_debt+1,100,'cash');
  raise exception 'Stale opening balance accepted' using errcode='PT001';
 exception when invalid_parameter_value or serialization_failure then null; end;
 if exists(select from public.sales where business_id=d and request_id=rejected)
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>before_debt
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>before_crates
 then raise exception 'Rejected no-deposit sale changed balances'; end if;
 result:=private.save_scoped_no_deposit_packing(d,request,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,null,null,null,legs,before_debt,100,'cash');
 sale:=(result->>'id')::uuid;
 if not result @> '{"total":2800,"paid":2500,"owing":300,"packing":[{"quantity":1,"depositTotal":0}]}'
   or not result @> jsonb_build_object('account',jsonb_build_object('bd',before_debt,'paidOld',100,
       'paidSale',2500,'cd',before_debt+200),'tenders',legs)
   or not private.check_packing_checkout(d,request) @> jsonb_build_object('status','saved','tenders',legs,
      'account',jsonb_build_object('bd',before_debt,'paidOld',100,'cd',before_debt+200))
   or private.save_scoped_no_deposit_packing(d,request,customer,dt,2500,'mixed',
      lines,'[]',bottles,packing,null,null,null,legs,before_debt,100,'cash') is distinct from result
 then raise exception 'No-deposit combined receipt/replay failed: %',result; end if;
 begin
  perform private.save_scoped_no_deposit_packing(d,request,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,null,null,null,legs);
  raise exception 'Previous payment stripped from a saved sale' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 if (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-7
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>before_crates-1
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>before_debt+200
  or (select count(*) from public.customer_payments where business_id=d and customer_id=customer)<>before_payments+1
  or exists(select from private.packing_deposit_receipts where business_id=d and sale_id=sale)
  or exists(select from private.sale_deposit_liabilities where business_id=d and sale_id=sale)
 then raise exception 'No-deposit sale duplicated stock/debt or recorded a refund liability'; end if;
end;
$combined$;
rollback;
