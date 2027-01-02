-- Disposable only. Verifies new price choice and stock/request identity, not UI.
savepoint loose_retail_case;
alter table public.stock disable trigger legacy_scope_business_write;
update public.stock set total_bottles=22 where business_id='a7300000-0000-4000-9000-000000000001'
 and product_id='a7300000-0000-4000-9000-000000000041';
alter table public.stock enable trigger legacy_scope_business_write;
do $proof$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 outsider constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 req constant uuid:='a7300000-0000-4000-9000-000000000199';
 items jsonb; saved jsonb; token uuid; old_sales bigint; old_debt integer; old_deposits bigint;
 rc jsonb:=jsonb_build_array(jsonb_build_object('crateTypeId',crate,'quantity',1));
 rb jsonb:='[{"bottleType":"A return bottle","quantity":22}]';
begin
 perform set_config('request.jwt.claim.sub',owner::text,true);
 update private.business_sales_gate set enabled=false where singleton;
 update private.business_customer_payment_gate set enabled=false where singleton;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira5-per-line-v5' where singleton;
 if not public.depot_loose_retail_price_available(d) then raise exception 'Owner v5 capability unavailable'; end if;
 if private.exact_checkout_five_naira_charge(jsonb_build_array(private.exact_checkout_wholesale_with_retail_loose_ratio(
   12,10300,5150,2575,1000,1,0,0,2,'wholesale')))->>'totalKobo' <> '1230000'
 or private.exact_checkout_five_naira_charge(jsonb_build_array(private.exact_checkout_line_ratio(
   12,10300,5150,2575,1000,1,0,0,2,'wholesale')))->>'totalKobo' <> '1202000'
 then raise exception 'Mixed-rate maths mismatch'; end if;
 if private.exact_checkout_five_naira_charge(jsonb_build_array(private.exact_checkout_wholesale_with_retail_loose_ratio(
   12,10301,5150,2575,1001,1,0,0,2,'wholesale')))->>'totalKobo' <> '1230500'
 then raise exception 'Whole line not rounded once'; end if;
 begin perform private.exact_checkout_wholesale_with_retail_loose_ratio(12,10300,5150,2575,null,1,0,0,2,'wholesale');
 raise exception 'Missing retail rate accepted'; exception when invalid_parameter_value then null; end;
 begin perform private.exact_checkout_wholesale_with_retail_loose_ratio(12,10300,5150,2575,1000,1,1,0,2,'wholesale');
 raise exception 'Mixed fractional crate accepted'; exception when invalid_parameter_value then null; end;
 select count(*) into old_sales from public.sales where business_id=d;
 select amount into strict old_debt from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into old_deposits from private.sale_deposit_liabilities where business_id=d;
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',2),
 'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
 'returnable',true,'bottleType','A return bottle','stock',22),'cratesTaken',1,'returnedCrates',1,'returnedBottles',22,
 'mode','wholesale','loosePriceMode','retail','priceVersion','exact-naira5-per-line-v5','quotedTotalKobo','900000'));
 begin perform public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',
 jsonb_set(items,'{0,loosePriceMode}','null'),rc,rb);
 raise exception 'Null marker accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',
 jsonb_set(items,'{0,priceVersion}','"exact-naira10-per-line-v4"'),rc,rb);
 raise exception 'Legacy price version accepted marker'; exception when invalid_parameter_value then null; end;
 begin perform public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',
 jsonb_set(items,'{0,expected,bottle}','499'),rc,rb);
 raise exception 'Stale reviewed bottle price accepted'; exception when invalid_parameter_value then null; end;
 if (select count(*) from public.sales where business_id=d)<>old_sales
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>22
 then raise exception 'Rejected sale changed stock'; end if;
 saved:=public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',items,rc,rb);
 if not saved @> '{"total":9000,"paid":9000,"owing":0}'::jsonb
 or (select count(*) from public.sales where business_id=d)<>old_sales+1
 or (select count(*) from public.sale_items where sale_id=(saved->>'id')::uuid)<>1
 or not exists(select from public.sale_items where sale_id=(saved->>'id')::uuid and product_id=product
  and total_bottles=22 and whole_crates=1 and line_total=9000 and crates_returned=1 and bottles_returned=22)
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>0
 or (select amount from public.money_owed where business_id=d and customer_id=customer)<>old_debt
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>old_deposits
 or not exists(select from public.sales where id=(saved->>'id')::uuid and request_payload->'lines'->0->>'loosePriceMode'='retail')
 then raise exception 'One-line stock/receipt amount mismatch'; end if;
 if public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',items,rc,rb) is distinct from saved
 then raise exception 'Exact retry changed receipt'; end if;
 begin perform public.save_business_sale_v2(d,req,customer,current_date,9000,'cash',
 jsonb_build_array((items->0)-'loosePriceMode'),rc,rb);
 raise exception 'Changed price mode accepted on same request'; exception when invalid_parameter_value then null; end;
 if not public.check_business_deposit_sale_request(d,req,false) @> jsonb_build_object('status','saved','saleId',saved->>'id','looseRetailItems',jsonb_build_array(jsonb_build_object('productId',product,'looseRetailPricing',
   jsonb_build_object('crates',1,'crateRate',8000,'bottles',2,'bottleRate',500,'rounding',0))))
 then raise exception 'Owner receipt recovery lost the frozen price split'; end if;
 select verification_token into strict token from public.sales where business_id=d and request_id=req;
 if not public.verify_receipt(token) @> '{"items":[{"looseRetailPricing":{"crates":1,"crateRate":8000,"bottles":2,"bottleRate":500,"rounding":0}}]}'::jsonb
 or public.verify_receipt(token)::text like '%'||product::text||'%'
 then raise exception 'Public receipt rate split missing or exposes private product identity'; end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 if public.depot_loose_retail_price_available(d) then raise exception 'Foreign owner capability'; end if;
 if (select count(*) from public.sales where business_id=d)<>old_sales+1
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>0
 then raise exception 'Replayed/foreign sale changed stock'; end if;
end $proof$;
rollback to savepoint loose_retail_case; release savepoint loose_retail_case;
