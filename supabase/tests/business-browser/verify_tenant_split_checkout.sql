-- Executed inside a disposable DB transaction; restore gates before returning.
create function pg_temp.fail_split_tender() returns trigger language plpgsql as $fail$
begin
 if new.method='pos' then raise exception 'Forced split ledger write failure' using errcode='23514'; end if;
 return new;
end $fail$;

do $split$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 own constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000148';
 plain_request constant uuid:='a7300000-0000-4000-9000-000000000149';
 legs constant jsonb:='[{"method":"transfer","amount":2500},{"method":"cash","amount":3500},{"method":"pos","amount":1500}]';
 stock integer; debt integer; rev bigint; last_sale uuid; plain_sale uuid;
 items jsonb; sale jsonb; token uuid; q jsonb; before_deposits bigint;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select amount into strict debt from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into before_deposits from private.sale_deposit_liabilities where business_id=d;
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),
  'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',legs,rev,6000,'transfer');
  raise exception 'Split checkout ignored paused sales';
 exception when insufficient_privilege then null; end;
 update private.business_sales_gate set enabled=true where singleton;
 begin
  perform public.save_business_sale_v2(d,request,customer,current_date,7500,'mixed',items,'[]','[]');
  raise exception 'Ordinary writer accepted mixed without review proof';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]','[{"method":"cash","amount":3500},{"method":"cash","amount":4000}]',rev,6000,'transfer');
  raise exception 'Duplicate payment method accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7501,items,'[]','[]',legs,rev,6000,'transfer');
  raise exception 'Incorrect tender sum accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',legs,rev,5999,'transfer');
  raise exception 'Deposit amount was not independently checked';
 exception when invalid_parameter_value then null; end;
 create trigger fail_split_tender before insert on public.sale_tender_legs for each row execute function pg_temp.fail_split_tender();
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',legs,rev,6000,'transfer');
  raise exception 'Expected a tender write failure';
 exception when check_violation then
  if sqlerrm<>'Forced split ledger write failure' then raise; end if;
 end;
 drop trigger fail_split_tender on public.sale_tender_legs;
 if exists(select from public.sales where business_id=d and request_id=request)
  or exists(select from public.stock_movements where business_id=d and request_id=request)
  or exists(select from private.tenant_split_sale_attempts)
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>debt
  or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_deposits
 then raise exception 'Failed ledger left behind a sale, deposit, stock or debt'; end if;

 sale:=public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',legs,rev,6000,'transfer');
 last_sale:=(sale->>'id')::uuid;
 if not sale @> '{"total":8000,"paid":7500,"owing":500,"deposit":{"amount":6000,"method":"transfer"}}'
 or (select count(*) from public.sale_tender_legs where sale_id=last_sale and old_debt_amount=0)<>3
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-20
 or (select amount from public.money_owed where business_id=d and customer_id=customer)<>debt+500
 then raise exception 'Incorrect persisted split sale: %',sale; end if;
 if public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',
   jsonb_build_array(legs->2,legs->0,legs->1),rev,6000,'transfer') is distinct from sale
 then raise exception 'Same payment methods in another order did not recover the original sale'; end if;
 begin
  perform public.save_business_split_sale(d,request,customer,current_date,7500,items,'[]','[]',
    '[{"method":"transfer","amount":2500},{"method":"cash","amount":4000},{"method":"pos","amount":1000}]',rev,6000,'transfer');
  raise exception 'Changed allocation reused the original request';
 exception when invalid_parameter_value then null; end;
 select verification_token into strict token from public.sales where id=last_sale;
 q:=public.verify_receipt(token);
 if not q @> '{"amount":7500,"balance":500,"method":"mixed","refundable_deposit":{"amount":6000,"method":"transfer"},"tenders":[{"method":"cash","amount":3500,"oldDebtAmount":0},{"method":"transfer","amount":2500,"oldDebtAmount":0},{"method":"pos","amount":1500,"oldDebtAmount":0}]}'
 then raise exception 'Public receipt did not preserve the authoritative split: %',q; end if;
 update private.business_sales_gate set enabled=false where singleton;
 if not public.check_business_deposit_sale_request(d,request) @> '{"status":"saved","paid":7500,"owing":500,"deposit":{"amount":6000}}'
 then raise exception 'Saved mixed sale was not recoverable while paused'; end if;
 perform set_config('request.jwt.claim.sub',wrong::text,true);
 begin
  perform public.check_business_deposit_sale_request(d,request);
  raise exception 'Unrelated owner recovered a split sale';
 exception when insufficient_privilege then null; end;
 -- A mixed payment without a refundable deposit uses the same exact ledger
 -- when all the expected empties are correctly returned.
 perform set_config('request.jwt.claim.sub',own::text,true);
 update private.business_sales_gate set enabled=true where singleton;
 items:=jsonb_set(jsonb_set(jsonb_set(items,'{0,expected,stock}',to_jsonb(stock-20)),
   '{0,returnedCrates}','1'),'{0,returnedBottles}','20');
 sale:=public.save_business_split_sale(d,plain_request,customer,current_date,7500,items,
   jsonb_build_array(jsonb_build_object('crateTypeId',crate,'quantity',1)),
   '[{"bottleType":"A return bottle","quantity":20}]',
   '[{"method":"cash","amount":3500},{"method":"transfer","amount":4000}]');
 plain_sale:=(sale->>'id')::uuid;
 if sale ? 'deposit' or exists(select from private.sale_deposit_liabilities where sale_id=plain_sale)
 or (select count(*) from public.sale_tender_legs where sale_id=plain_sale)<>2
 then raise exception 'Mixed sale without deposit did not stay separate'; end if;
 update private.business_sales_gate set enabled=false where singleton;
 if exists(select from private.tenant_split_sale_attempts) or has_function_privilege('anon',
   'public.save_business_split_sale(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,bigint,integer,text)','execute')
 then raise exception 'Temporary split authorization escaped scope'; end if;
end $split$;
