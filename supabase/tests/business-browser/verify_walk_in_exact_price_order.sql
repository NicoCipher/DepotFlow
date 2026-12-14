-- Disposable database only. Checks a ₦795 wholesale bottle rounded to ₦800 after installing the reviewed v4 writer and order correction.
begin;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.products disable trigger record_product_selling_price;
update public.products set full_crate_price=15900
 where business_id='a7300000-0000-4000-9000-000000000001' and id='a7300000-0000-4000-9000-000000000041';
alter table public.products enable trigger legacy_scope_business_write;
alter table public.products enable trigger record_product_selling_price;
-- The preceding browser scenario can exhaust this drink. Seed one bottle
-- for this independent assertion; this transaction is always rolled back.
alter table public.stock disable trigger legacy_scope_business_write;
update public.stock set total_bottles=1
 where business_id='a7300000-0000-4000-9000-000000000001' and product_id='a7300000-0000-4000-9000-000000000041';
alter table public.stock enable trigger legacy_scope_business_write;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 rival_depot constant uuid:='a7300000-0000-4000-9000-000000000002';
 actor text; other text;
 request constant uuid:='a7300000-0000-4000-9000-000000000190';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 lines jsonb; emptied jsonb; result jsonb; token uuid; stock integer; ledger jsonb;
begin
 -- Browser CI replaces the SQL seed IDs with real disposable Auth users.
 -- Resolve exactly one active owner of each named test depot, not any caller.
 select user_id::text into strict actor from private.business_memberships
  where business_id=d and member_kind='owner' and status='active';
 select user_id::text into strict other from private.business_memberships
  where business_id=rival_depot and member_kind='owner' and status='active';
 if actor=other then raise exception 'Walk-in fixture requires two different owners'; end if;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 perform set_config('request.jwt.claim.sub',actor,true);
 if not public.can_record_walk_in_sale(d) then raise exception 'Selected owner cannot see walk-in checkout'; end if;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select jsonb_build_array(jsonb_build_object(
  'productId',p.id,'mode','wholesale','priceVersion','exact-naira10-per-line-v4','quotedTotalKobo','80000','quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',1),
  'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
    'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
    'bottleType',p.bottle_type,'stock',stock),'cratesTaken',0,'returnedCrates',0,'returnedBottles',1)),
  jsonb_build_array(jsonb_build_object('bottleType',p.bottle_type,'quantity',1))
 into strict lines,emptied from public.products p where p.id=product and p.business_id=d;
 select jsonb_build_array((select count(*) from public.money_owed where business_id=d),
   (select count(*) from private.sale_deposit_liabilities where business_id=d),
   (select count(*) from public.bottle_obligations where business_id=d),
   (select count(*) from public.crate_obligations where business_id=d),
   (select count(*) from public.customers where business_id=d)) into ledger;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform public.save_walk_in_sale(d,request,current_date,800,'transfer',lines,'[]',emptied);
  raise exception 'Another owner saved a walk-in sale';
 exception when insufficient_privilege then null; end;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 perform set_config('request.jwt.claim.sub',actor,true);
 begin
  perform public.save_walk_in_sale(d,request,current_date,0,'cash',lines,'[]',emptied);
  raise exception 'An unpaid walk-in wrote stock or debt';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Walk-in sales must be paid%' then raise; end if;
 end;
 begin
  perform public.save_walk_in_sale(d,request,current_date,450,'transfer',lines,'[]',emptied);
  raise exception 'A partly paid walk-in created a balance';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Walk-in sales must be paid%' then raise; end if;
 end;
 begin
  perform public.save_walk_in_sale(d,request,current_date,800,'cash',jsonb_set(lines,'{0,returnedBottles}','0'),'[]','[]');
  raise exception 'A walk-in with owed bottles was accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Walk-in sales must be paid%' then raise; end if;
 end;
 begin
  perform public.save_walk_in_sale(d,request,current_date,800,'transfer',jsonb_set(lines,'{0,quotedTotalKobo}','"79000"'),'[]',emptied);
  raise exception 'An outdated quote was accepted';
 exception when invalid_parameter_value then
  if sqlerrm is distinct from 'The sale total changed. Review the sale again.' then raise; end if;
 end;
 if exists (select 1 from public.sales where business_id=d and request_id=request)
  or (select total_bottles from public.stock where business_id=d and product_id=product) <> stock
 then raise exception 'A rejected sale changed stock or created a receipt'; end if;
 result:=public.save_walk_in_sale(d,request,current_date,800,'transfer',lines,'[]',emptied);
 if not result @> '{"total":800,"paid":800,"owing":0,"customer":null}'
  or public.save_walk_in_sale(d,request,current_date,800,'transfer',lines,'[]',emptied) is distinct from result
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-1
 then raise exception 'Walk-in save or retry changed sale or stock incorrectly'; end if;
 select verification_token into strict token from public.sales
  where business_id=d and request_id=request and customer_id is null and receipt_customer_name='Walk-in customer';
 if public.verify_receipt(token) is null then raise exception 'Walk-in receipt could not be verified'; end if;
 if ledger is distinct from jsonb_build_array((select count(*) from public.money_owed where business_id=d),
   (select count(*) from private.sale_deposit_liabilities where business_id=d),
   (select count(*) from public.bottle_obligations where business_id=d),
   (select count(*) from public.crate_obligations where business_id=d),
   (select count(*) from public.customers where business_id=d))
 then raise exception 'Walk-in changed customer or obligations'; end if;
end;
$test$;
rollback;
