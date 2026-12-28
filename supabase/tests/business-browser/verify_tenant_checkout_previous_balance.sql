-- Disposable fixture only. Never use hosted data or enable a real gate.
-- PostgREST selects a read-only transaction for a STABLE routine. The
-- authorization chain takes a row lock, so the endpoint must stay VOLATILE.
do $balance_endpoint$
begin
 if (select provolatile from pg_proc
     where oid='public.owner_checkout_previous_balance(uuid,uuid)'::regprocedure) <> 'v'
 then raise exception 'Previous-balance RPC must support a POST transaction with row locks'; end if;
end $balance_endpoint$;
create function pg_temp.fail_previous_checkout() returns trigger language plpgsql as $fail$
begin raise exception 'Forced checkout deposit failure' using errcode='23514'; end $fail$;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 outsider constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000161';
 legs constant jsonb:='[{"method":"cash","amount":3500},{"method":"transfer","amount":2500},{"method":"pos","amount":1500}]';
 stock integer; opening integer; rev bigint; items jsonb; saved jsonb; reviewed jsonb; token uuid;
 paid_old integer:=300; payments bigint; sales bigint; deposits bigint;
begin
 perform set_config('request.jwt.claim.sub',owner::text,true);
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select amount into strict opening from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into payments from public.customer_payments where business_id=d;
 select count(*) into sales from public.sales where business_id=d;
 select count(*) into deposits from private.sale_deposit_liabilities where business_id=d;
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),
  'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
 begin
  perform public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer');
  raise exception 'Combined payment bypassed paused sales';
 exception when insufficient_privilege then null; end;
 update private.business_sales_gate set enabled=true where singleton;
 begin
  perform public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer');
  raise exception 'Combined payment bypassed paused balance payments';
 exception when insufficient_privilege then null; end;
 update private.business_customer_payment_gate set enabled=true where singleton;
 if public.owner_checkout_previous_balance(d,customer) is distinct from opening then raise exception 'Wrong current balance'; end if;
 begin
  perform public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening+1,paid_old,'pos',legs,rev,6000,'transfer');
  raise exception 'Stale reviewed balance was accepted';
 exception when serialization_failure then null; end;
 create trigger fail_checkout_deposit before insert on private.sale_deposit_liabilities
 for each row execute function pg_temp.fail_previous_checkout();
 begin
  perform public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer');
  raise exception 'Expected late deposit write failure';
 exception when check_violation then
  if sqlerrm<>'Forced checkout deposit failure' then raise; end if;
 end;
 drop trigger fail_checkout_deposit on private.sale_deposit_liabilities;
 if (select count(*) from public.customer_payments where business_id=d)<>payments
 or (select count(*) from public.sales where business_id=d)<>sales
 or (select amount from public.money_owed where business_id=d and customer_id=customer)<>opening
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>deposits
 or exists(select from private.tenant_checkout_previous_balance_attempts)
 then raise exception 'Failed checkout left a previous payment, sale, stock or deposit change'; end if;
 saved:=public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer');
 if not saved @> jsonb_build_object('total',8000,'paid',7500,'owing',500,
   'account',jsonb_build_object('bd',opening,'paidOld',300,'oldDebtMethod','pos','paidSale',7500,'collected',7800,'cd',opening+200),
   'deposit',jsonb_build_object('amount',6000,'method','transfer'))
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>opening+200
  or (select count(*) from public.customer_payments where business_id=d)<>payments+1
  or (select count(*) from public.sales where business_id=d)<>sales+1
  or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>deposits+1
 then raise exception 'Wrong combined settlement: %',saved; end if;
 if public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'pos',legs,rev,6000,'transfer') is distinct from saved
 then raise exception 'Exact replay changed the sale'; end if;
 begin
  perform public.save_business_sale_with_previous_balance(d,request,customer,current_date,7500,'mixed',
   items,'[]','[]',opening,paid_old,'cash',legs,rev,6000,'transfer');
  raise exception 'Same-request changed old payment method';
 exception when invalid_parameter_value then null; end;
 if (select count(*) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid and old_debt_amount=0)<>3
  or (select sum(sale_amount) from public.sale_tender_legs where sale_id=(saved->>'id')::uuid)<>7500
  or not exists(select from public.customer_payments where business_id=d and customer_id=customer
    and method='pos' and amount=300 and receipt_number=saved->'account'->>'debtPaymentReference')
 then raise exception 'Tender rows and previous-balance receipt did not stay separate'; end if;
 select verification_token into strict token from public.sales where id=(saved->>'id')::uuid;
 reviewed:=public.verify_receipt(token);
 if not reviewed @> jsonb_build_object('account',saved->'account','refundable_deposit',saved->'deposit',
   'tenders','[{"method":"cash","saleAmount":3500,"oldDebtAmount":0},{"method":"transfer","saleAmount":2500,"oldDebtAmount":0},{"method":"pos","saleAmount":1500,"oldDebtAmount":0}]'::jsonb)
 then raise exception 'Public repayment receipt did not preserve three separate purposes: %',reviewed; end if;
 -- One-method sale that gets every expected empty back still supports an
 -- independently recorded balance payment, without creating a deposit.
 reviewed:=public.save_business_sale_with_previous_balance(d,'a7300000-0000-4000-9000-000000000162',customer,current_date,8000,'cash',
   jsonb_build_array(jsonb_set(jsonb_set(jsonb_set(items->0,'{expected,stock}',to_jsonb(stock-20)),
     '{returnedCrates}','1'),'{returnedBottles}','20')),
   jsonb_build_array(jsonb_build_object('crateTypeId',crate,'quantity',1)),
   '[{"bottleType":"A return bottle","quantity":20}]',opening+200,paid_old,'transfer');
 if reviewed ? 'deposit' or not reviewed @> jsonb_build_object('account',
   jsonb_build_object('paidSale',8000,'paidOld',300,'oldDebtMethod','transfer','cd',opening-100))
 then raise exception 'No-deposit combined sale lost the previous-balance split: %',reviewed; end if;
 update private.business_sales_gate set enabled=false where singleton;
 update private.business_customer_payment_gate set enabled=false where singleton;
 if not public.check_business_deposit_sale_request(d,request,p_close=>false) @> jsonb_build_object(
   'status','saved','saleId',saved->>'id','account',saved->'account','deposit',saved->'deposit')
  or (select count(*) from public.sales where business_id=d and request_id=request)<>1
  or (select count(*) from public.customer_payments
    where business_id=d and receipt_number=saved->'account'->>'debtPaymentReference')<>1
 then raise exception 'Saved payment could not recover while writes were paused'; end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin
  perform public.check_business_deposit_sale_request(d,request);
  raise exception 'Another owner could recover account';
 exception when insufficient_privilege then null; end;
end $test$;
