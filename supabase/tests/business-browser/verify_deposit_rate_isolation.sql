-- Disposable fixture only; no hosted DB. Restore the fixture sales gate.
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 pa constant uuid:='a7300000-0000-4000-9000-000000000041';
 pb constant uuid:='a7300000-0000-4000-9000-000000000042';
 ca constant uuid:='a7300000-0000-4000-9000-000000000031';
 cb constant uuid:='a7300000-0000-4000-9000-000000000032';
 denied_b constant uuid:='a7300000-0000-4000-9000-000000000151';
 denied_both constant uuid:='a7300000-0000-4000-9000-000000000152';
 a_ok constant uuid:='a7300000-0000-4000-9000-000000000153';
 bottles_ok constant uuid:='a7300000-0000-4000-9000-000000000154';
 a_stock integer; b_stock integer; debt integer; rev bigint; movements bigint;
 deposits bigint; sale_count bigint; rates jsonb; a_line jsonb; b_line jsonb; posted jsonb;
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 rates:=private.save_owner_depot_deposit_terms(d,rev,150,jsonb_build_array(
  jsonb_build_object('crateTypeId',ca,'completeAmount',6000,'crateOnlyAmount',1600),
  jsonb_build_object('crateTypeId',cb,'completeAmount',3300,'crateOnlyAmount',1300)));
 rev:=(rates->>'revision')::bigint;
 -- Simulate a historical stale B fingerprint without relaxing catalogue guards.
 update private.depot_deposit_term_revisions t set crate_terms=(
  select jsonb_agg(case when x->>'crateTypeId'=cb::text
   then x||jsonb_build_object('physicalIdentity',repeat('0',32)) else x end order by x->>'crateTypeId')
  from jsonb_array_elements(t.crate_terms) x)
 where t.business_id=d and t.revision=rev;
 rates:=public.owner_checkout_deposit_rates(d);
 if not rates @> jsonb_build_object('revision',rev,'packagingChanged',true,'staleCrateIds',jsonb_build_array(cb),
  'crates',jsonb_build_array(jsonb_build_object('crateTypeId',ca,'completeAmount',6000)))
  or rates->'crates' @> jsonb_build_array(jsonb_build_object('crateTypeId',cb))
  or (rates->'crates'->0) ? 'physicalIdentity'
 then raise exception 'Checkout rate reader did not retain A and withhold stale B: %',rates; end if;
 select total_bottles into strict a_stock from public.stock where business_id=d and product_id=pa;
 select total_bottles into strict b_stock from public.stock where business_id=d and product_id=pb;
 select amount into strict debt from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into movements from public.stock_movements where business_id=d;
 select count(*) into deposits from private.sale_deposit_liabilities where business_id=d;
 select count(*) into sale_count from public.sales where business_id=d;
 a_line:=jsonb_build_object('productId',pa,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',ca,
  'returnable',true,'bottleType','A return bottle','stock',a_stock),'cratesTaken',1,'returnedCrates',0,'returnedBottles',0);
 b_line:=jsonb_build_object('productId',pb,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',6000,'half',3000,'quarter',1500,'bottle',500,'size',12,'crate',cb,
  'returnable',true,'bottleType','B return bottle','stock',b_stock),'cratesTaken',1,'returnedCrates',0,'returnedBottles',0);
 update private.business_sales_gate set enabled=true where singleton;
 begin
  perform public.save_business_sale_with_deposit(d,denied_b,customer,current_date,6000,'cash',jsonb_build_array(b_line),'[]','[]',rev,3300,'cash');
  raise exception 'Stale B rate charged';
 exception when serialization_failure then
  if sqlerrm<>'Deposit crate changed. Review the affected crate.' then raise; end if;
 end;
 begin
  perform public.save_business_split_sale(d,denied_both,customer,current_date,13000,jsonb_build_array(a_line,b_line),'[]','[]',
    '[{"method":"cash","amount":5000},{"method":"transfer","amount":8000}]',rev,9300,'pos');
  raise exception 'Mixed A and B with a stale crate saved';
 exception when serialization_failure then
  if sqlerrm<>'Deposit crate changed. Review the affected crate.' then raise; end if;
 end;
 if (select total_bottles from public.stock where business_id=d and product_id=pa)<>a_stock
  or (select total_bottles from public.stock where business_id=d and product_id=pb)<>b_stock
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>debt
  or (select count(*) from public.stock_movements where business_id=d)<>movements
  or (select count(*) from public.sales where business_id=d)<>sale_count
  or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>deposits
  or exists(select from private.tenant_split_sale_attempts) or exists(select from private.deposit_checkout_attempts)
 then raise exception 'Blocked crate sale left partial writes'; end if;

 posted:=public.save_business_sale_with_deposit(d,a_ok,customer,current_date,8000,'cash',jsonb_build_array(a_line),'[]','[]',rev,6000,'cash');
 if not posted @> '{"paid":8000,"deposit":{"amount":6000}}' then raise exception 'A did not use its verified rate'; end if;
 -- B's crate was returned. Only missing bottles use the independent bottle price.
 posted:=public.save_business_sale_with_deposit(d,bottles_ok,customer,current_date,6000,'cash',
  jsonb_build_array(jsonb_set(b_line,'{returnedCrates}','1')),
  jsonb_build_array(jsonb_build_object('crateTypeId',cb,'quantity',1)),'[]',rev,1800,'transfer');
 if not posted @> '{"paid":6000,"deposit":{"amount":1800}}' then raise exception 'B bottle-only deposit should not use the stale crate rate'; end if;
 update private.business_sales_gate set enabled=false where singleton;
end $test$;
