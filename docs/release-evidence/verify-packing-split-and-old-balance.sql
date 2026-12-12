-- Disposable fixture: split payment, prior debt, and independent deposits.
begin;
alter table public.customers disable trigger legacy_scope_business_write;
update public.customers set empties_deposit_required=true where id='a7300000-0000-4000-9000-000000000051';
alter table public.customers enable trigger legacy_scope_business_write;
do $combined$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000441';
 rejected constant uuid:='a7300000-0000-4000-9000-000000000442';
 dt date := (pg_catalog.now() at time zone 'Africa/Lagos')::date;
 stock integer; before_crates integer; before_debt integer; before_payments integer; pk uuid;
 legs constant jsonb:='[{"method":"cash","amount":1000},{"method":"transfer","amount":1500}]';
 lines jsonb; bottles jsonb; terms jsonb; packing jsonb; result jsonb; sale uuid;
 revision bigint;
begin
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
 revision:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 terms:=private.save_owner_depot_deposit_terms(d,revision,100,jsonb_build_array(
  jsonb_build_object('crateTypeId',pk,'completeAmount',3000,'crateOnlyAmount',1200)));
 revision:=(terms->>'revision')::bigint;
 begin
  perform private.save_named_sale_with_paid_packing(d,rejected,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,revision,1199,'transfer',revision,300,'pos',legs,before_debt,100,'cash');
  raise exception 'Wrong packing amount accepted a combined sale' using errcode='PT001';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Packing deposit received does not match%' then raise; end if;
 end;
 if exists(select from public.sales where business_id=d and request_id=rejected)
  or exists(select from private.sale_deposit_liabilities where business_id=d and request_id=rejected)
  or exists(select from private.packing_deposit_receipts where business_id=d and request_id=rejected)
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>before_debt
  or (select count(*) from public.customer_payments where business_id=d and customer_id=customer)<>before_payments
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>before_crates
 then raise exception 'Rejected packing charge failed to roll back ordinary deposit accounting'; end if;

 result:=private.save_named_sale_with_paid_packing(d,request,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,revision,1200,'transfer',revision,300,'pos',legs,before_debt,100,'cash');
 sale:=(result->>'id')::uuid;
 if not result @> '{"total":2800,"paid":2500,"owing":300,"deposit":{"amount":300,"method":"pos"},"packingDeposit":{"amount":1200,"method":"transfer"}}'
   or not result @> jsonb_build_object('account',jsonb_build_object('bd',before_debt,'paidOld',100,
      'paidSale',2500,'cd',before_debt+200),'tenders',legs)
   or not exists(select from private.sale_deposit_liabilities where business_id=d and sale_id=sale
      and amount=300 and components @> '[{"kind":"loose-bottle","quantity":3,"unitAmount":100}]'
      and not components @> '[{"kind":"bare-crate"}]')
   or not private.check_packing_checkout(d,request) @>
      '{"status":"saved","deposit":{"amount":300,"method":"pos"},"packingDeposit":{"amount":1200,"method":"transfer"}}'
   or not private.check_packing_checkout(d,request) @>
      jsonb_build_object('account',jsonb_build_object('bd',before_debt,'paidOld',100,'cd',before_debt+200),'tenders',legs)
   or private.save_named_sale_with_paid_packing(d,request,customer,dt,2500,'mixed',
      lines,'[]',bottles,packing,revision,1200,'transfer',revision,300,'pos',legs,before_debt,100,'cash') is distinct from result
  then raise exception 'Combine/recover both deposit ledgers failed: %',result; end if;

 begin
  perform private.save_named_sale_with_paid_packing(d,request,customer,dt,2500,'mixed',
   lines,'[]',bottles,packing,revision,1200,'transfer',revision,300,'pos',legs);
  raise exception 'Prior debt payment could be stripped on retry' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 if (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-7
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=pk)<>before_crates-1
  or (select amount from public.money_owed where business_id=d and customer_id=customer) is distinct from before_debt+200
  or (select count(*) from public.customer_payments where business_id=d and customer_id=customer)<>before_payments+1
  or (select count(*) from private.packing_deposit_receipts where business_id=d and sale_id=sale)<>1
  or (select count(*) from private.sale_deposit_liabilities where business_id=d and sale_id=sale)<>1
 then raise exception 'Combined charge changed debt, duplicated rows, or spent stock twice'; end if;
end;
$combined$;
rollback;
