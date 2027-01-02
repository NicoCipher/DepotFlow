-- Disposable rehearsal only, run after existing unscoped previous-balance stack.
-- Every case is rolled back; no business data or activation.
savepoint mixed_exact_1;
create function pg_temp.fail_mixed_old_deposit() returns trigger language plpgsql as $failure$
begin raise exception 'Forced mixed old payment rollback' using errcode='23514'; end $failure$;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 outsider constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000181';
 legs constant jsonb:='[{"method":"cash","saleAmount":3500,"oldDebtAmount":150},{"method":"pos","saleAmount":1500,"oldDebtAmount":150},{"method":"transfer","saleAmount":2500,"oldDebtAmount":0}]';
 old_tenders constant jsonb:='[{"method":"cash","amount":150},{"method":"pos","amount":150}]';
 changed jsonb:='[{"method":"cash","saleAmount":3500,"oldDebtAmount":100},{"method":"pos","saleAmount":1500,"oldDebtAmount":200},{"method":"transfer","saleAmount":2500,"oldDebtAmount":0}]';
 stock integer; opening integer; rev bigint; items jsonb; saved jsonb; recovered jsonb; payment_id uuid;
 payments bigint; sales bigint; deposits bigint; verified_sale jsonb; verified_payment jsonb;
begin
 perform set_config('request.jwt.claim.sub',owner::text,true);
 update private.business_sales_gate set enabled=false where singleton;
 update private.business_customer_payment_gate set enabled=false where singleton;
 update private.full_checkout_pilot set enabled=false,business_id=d where singleton;
 update private.exact_checkout_gate set business_id=d,enabled=true,price_version='exact-naira5-per-line-v5' where singleton;
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 alter table public.stock disable trigger legacy_scope_business_write;
 update public.stock set total_bottles=40 where business_id=d and product_id=product;
 alter table public.stock enable trigger legacy_scope_business_write;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select amount into strict opening from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into payments from public.customer_payments where business_id=d;
 select count(*) into sales from public.sales where business_id=d;
 select count(*) into deposits from private.sale_deposit_liabilities where business_id=d;
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',2),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),
  'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
 items:=jsonb_build_array(items->0||'{"mode":"wholesale","priceVersion":"exact-naira5-per-line-v5","loosePriceMode":"retail","quotedTotalKobo":"900000"}'::jsonb);
 begin
  perform public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
  raise exception 'Mixed old payment bypassed paused sales';
 exception when insufficient_privilege then null; end;
 update private.full_checkout_pilot set enabled=true where singleton;
 update private.business_customer_payment_gate set enabled=true where singleton;
 begin
  perform public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
  raise exception 'Mixed old payment bypassed paused payments';
 exception when insufficient_privilege then null; end;
 update private.business_customer_payment_gate set enabled=false where singleton;
 begin
  perform public.record_business_customer_payment(d,request,customer,300,current_date,'mixed');
  raise exception 'Direct payment fabricated mixed allocation';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening+1,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
  raise exception 'Stale mixed opening accepted';
 exception when sqlstate 'PT409' then
  if sqlerrm<>'Previous balance changed. Review this sale again.' then raise; end if;
 end;
 create trigger fail_mixed_deposit before insert on private.sale_deposit_liabilities
 for each row execute function pg_temp.fail_mixed_old_deposit();
 begin
  perform public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
  raise exception 'Expected forced late failure';
 exception when check_violation then
  if sqlerrm<>'Forced mixed old payment rollback' then raise; end if;
 end;
 drop trigger fail_mixed_deposit on private.sale_deposit_liabilities;
 if (select count(*) from public.customer_payments where business_id=d)<>payments
 or (select count(*) from public.sales where business_id=d)<>sales
 or (select amount from public.money_owed where business_id=d and customer_id=customer)<>opening
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>deposits
 or exists(select from private.tenant_checkout_previous_balance_attempts)
 then raise exception 'Failed mixed checkout changed payment, sale, stock or deposit'; end if;
 saved:=public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
 if not saved @> jsonb_build_object('fullTenders',legs,'total',9000,'paid',7500,'owing',1500,
   'account',jsonb_build_object('bd',opening,'paidOld',300,'oldDebtMethod','mixed','oldDebtTenders',old_tenders,
     'paidSale',7500,'collected',7800,'cd',opening+1200),'deposit',jsonb_build_object('amount',12500,'method','transfer','agreement','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb))
 or (select amount from public.money_owed where business_id=d and customer_id=customer)<>opening+1200
 or (select count(*) from public.customer_payments where business_id=d)<>payments+1
 or (select count(*) from public.sales where business_id=d)<>sales+1
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>deposits+1
 then raise exception 'Mixed checkout settlement mismatch: %', saved; end if;
 select id into strict payment_id from public.customer_payments where business_id=d and customer_id=customer
  and method='mixed' and amount=300 and receipt_number=saved->'account'->>'debtPaymentReference';
 if (select count(*) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid)<>3
 or (select sum(sale_amount) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid)<>7500
 or (select sum(old_debt_amount) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid)<>300
 or (select count(*) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid and old_debt_payment_id=payment_id)<>2
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-22
 then raise exception 'Mixed old payment ledger or stock mismatch'; end if;
 select public.verify_receipt(verification_token) into strict verified_sale from public.sales where id=(saved->>'id')::uuid;
 select public.verify_receipt(verification_token) into strict verified_payment from public.customer_payments where id=payment_id;
 if not verified_sale @> jsonb_build_object('kind','sale','method','mixed','amount',7500,
     'account',saved->'account','tenders',
      '[{"method":"cash","amount":3650,"saleAmount":3500,"oldDebtAmount":150},{"method":"pos","amount":1650,"saleAmount":1500,"oldDebtAmount":150},{"method":"transfer","amount":2500,"saleAmount":2500,"oldDebtAmount":0}]'::jsonb)
 or not verified_sale @> '{"items":[{"looseRetailPricing":{"crates":1,"crateRate":8000,"bottles":2,"bottleRate":500,"rounding":0}}]}'::jsonb
 or not verified_payment @> jsonb_build_object('kind','payment','method','mixed','amount',300,'tenders',
      '[{"method":"cash","amount":150,"saleAmount":0,"oldDebtAmount":150},{"method":"pos","amount":150,"saleAmount":0,"oldDebtAmount":150}]'::jsonb)
 then raise exception 'Public tokens did not separate sale and old payment'; end if;
 if public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,legs,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb) is distinct from saved
 then raise exception 'Exact replay changed mixed old payment'; end if;
 begin
  perform public.save_business_sale_with_mixed_previous_balance(d,request,customer,current_date,7500,
   items,'[]','[]',opening,300,changed,rev,12500,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}'::jsonb);
  raise exception 'Same request changed old tender allocations';
 exception when invalid_parameter_value then null; end;
 update private.full_checkout_pilot set enabled=false where singleton;
 recovered:=public.check_business_deposit_sale_request(d,request,p_close=>false);
 if not recovered @> jsonb_build_object('status','saved','saleId',saved->>'id','account',saved->'account','deposit',saved->'deposit')
 or not recovered @> jsonb_build_object('looseRetailItems',jsonb_build_array(jsonb_build_object('productId',product,'looseRetailPricing',jsonb_build_object('crates',1,'crateRate',8000,'bottles',2,'bottleRate',500,'rounding',0))))
 or (select count(*) from public.customer_payments where business_id=d)<>payments+1
 or (select count(*) from public.sales where business_id=d)<>sales+1
 then raise exception 'Mixed previous payment not recovered without duplicate'; end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin
  perform public.check_business_deposit_sale_request(d,request,p_close=>false);
  raise exception 'Foreign owner recovered mixed payment';
 exception when insufficient_privilege then null; end;
end $test$;
rollback to savepoint mixed_exact_1; release savepoint mixed_exact_1;

