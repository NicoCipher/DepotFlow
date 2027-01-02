-- Disposable scoped checkout after both global switches are paused.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 actor constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 request constant uuid:='a7300000-0000-4000-9000-000000000190';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 lines jsonb; emptied jsonb; result jsonb; token uuid; stock integer; ledger jsonb;
begin
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 perform set_config('request.jwt.claim.sub',actor,true);
 if not public.can_record_walk_in_sale(d) then raise exception 'Selected owner cannot see walk-in checkout'; end if;
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select jsonb_build_array(jsonb_build_object(
  'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',1),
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
  perform public.save_walk_in_sale(d,request,current_date,500,'transfer',lines,'[]',emptied);
  raise exception 'Another owner saved a walk-in sale';
 exception when insufficient_privilege then null; end;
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
  perform public.save_walk_in_sale(d,request,current_date,500,'cash',jsonb_set(lines,'{0,returnedBottles}','0'),'[]','[]');
  raise exception 'A walk-in with owed bottles was accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like 'Walk-in sales must be paid%' then raise; end if;
 end;
 result:=public.save_walk_in_sale(d,request,current_date,500,'transfer',lines,'[]',emptied);
 if not result @> '{"total":500,"paid":500,"owing":0,"customer":null}'
  or public.save_walk_in_sale(d,request,current_date,500,'transfer',lines,'[]',emptied) is distinct from result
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
  -- The correction is an operator action, not an authenticated API.
  if has_function_privilege('authenticated','private.correct_paid_walk_in_business_date(uuid,uuid,text,date,date,integer,integer,uuid)','EXECUTE')
    or has_function_privilege('service_role','private.correct_paid_walk_in_business_date(uuid,uuid,text,date,date,integer,integer,uuid)','EXECUTE') then
   raise exception 'App clients got operator correction access';
  end if;
  declare
   original public.sales%rowtype;
   observed public.sales%rowtype;
   old_move jsonb;
   new_move jsonb;
   approval constant uuid:='a7300000-0000-4000-9000-000000000192';
   corrected_sale uuid:=(result->>'id')::uuid;
  begin
   select * into strict original from public.sales s where id=corrected_sale;
   select to_jsonb(m)-'business_date' into strict old_move from public.stock_movements m where m.sale_id=corrected_sale;
   begin
    update public.sales set business_date=original.business_date-1 where id=corrected_sale;
    raise exception 'Plain update bypassed the existing immutability guard';
   exception when insufficient_privilege then null; end;
   if not private.correct_paid_walk_in_business_date(d,corrected_sale,original.receipt_number,original.business_date,
     original.business_date-1,500,1,approval) @> '{"state":"corrected","updatedStockDates":1}'
   then raise exception 'Audited date correction did not post'; end if;
   if not private.correct_paid_walk_in_business_date(d,corrected_sale,original.receipt_number,original.business_date,
     original.business_date-1,500,1,approval) @> '{"state":"already_corrected"}'
   then raise exception 'Correction did not replay'; end if;
   select * into strict observed from public.sales s where id=corrected_sale;
   select to_jsonb(m)-'business_date' into strict new_move from public.stock_movements m
    where m.sale_id=corrected_sale and m.business_date=original.business_date-1;
   if observed.business_date is distinct from original.business_date-1
    or (to_jsonb(observed)-'business_date') is distinct from (to_jsonb(original)-'business_date')
    or new_move is distinct from old_move
    or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-1
    or not exists(select 1 from private.walk_in_date_corrections a where a.sale_id=corrected_sale and a.approval_ref=approval)
   then raise exception 'Correction changed stock, receipt identity, or financial facts'; end if;
  end;
end;
$test$;
rollback;
