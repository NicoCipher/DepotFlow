-- Extend the isolated charge/return/payout fixture. Two open sale receipts
-- share a product and customer, but their rates and outstanding pieces differ.
update private.business_sales_gate set enabled=true where singleton;
do $receipt_view$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong_owner constant uuid:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 req uuid; sale_id uuid; older uuid; newer uuid; credit uuid; q jsonb; snapshot jsonb; n integer;
 rates integer[]:=array[3500,4500];
 stock integer;
begin
 perform set_config('request.jwt.claim.sub',owner::text,true);
 for n in 1..2 loop
  perform private.save_owner_depot_deposit_terms(d,n+1,100,jsonb_build_array(jsonb_build_object(
   'crateTypeId',crate,'completeAmount',rates[n],'crateOnlyAmount',1000)));
  req:=gen_random_uuid();
  select total_bottles into stock from public.stock where business_id=d and product_id=product;
  q:=public.save_business_sale_v2(d,req,customer,current_date,8000,'cash',jsonb_build_array(jsonb_build_object(
   'productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
   'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,
    'size',20,'crate',crate,'returnable',true,'bottleType','A return bottle','stock',stock),
    'cratesTaken',1,'returnedCrates',0,'returnedBottles',0)),'[]','[]');
  sale_id:=(q->>'id')::uuid;
  perform set_config('depotflow.business_sale_business_id',d::text,true);
  perform set_config('depotflow.business_sale_actor_id',owner::text,true);
  perform set_config('depotflow.business_sale_request_id',req::text,true);
  perform private.record_sale_deposit_liability(d,sale_id,req,n+2,rates[n],'cash');
  if n=1 then older:=sale_id; else newer:=sale_id; end if;
 end loop;
 perform private.accept_exact_deposit_return(d,older,gen_random_uuid(),product,'complete-set',0,crate,1,'A return bottle',8);
 snapshot:=public.owner_customer_deposit_returns(d,customer);
 if not snapshot->'items' @> jsonb_build_array(
   jsonb_build_object('saleId',older,'unitAmount',3500,'cratesStillOwed',0,'bottlesStillOwed',12,'creditEarned',0),
   jsonb_build_object('saleId',newer,'unitAmount',4500,'cratesStillOwed',1,'bottlesStillOwed',20,'creditEarned',0),
   jsonb_build_object('unitAmount',3000,'creditEarned',3000,'payoutRecorded',3000))
 or jsonb_array_length(snapshot->'items')<>3
 then raise exception 'The two original receipts or their progress were merged: %',snapshot; end if;
 -- Real synthetic checkouts and settlements bury both open sales behind
 -- one full history page; open-only filtering must happen before the limit.
 for n in 1..30 loop
  req:=gen_random_uuid();
  select total_bottles into stock from public.stock where business_id=d and product_id=product;
  q:=public.save_business_sale_v2(d,req,customer,current_date,8000,'cash',jsonb_build_array(jsonb_build_object(
   'productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
   'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,
    'size',20,'crate',crate,'returnable',true,'bottleType','A return bottle','stock',stock),
    'cratesTaken',1,'returnedCrates',0,'returnedBottles',0)),'[]','[]');
  sale_id:=(q->>'id')::uuid;
  perform set_config('depotflow.business_sale_business_id',d::text,true);
  perform set_config('depotflow.business_sale_actor_id',owner::text,true);
  perform set_config('depotflow.business_sale_request_id',req::text,true);
  perform private.record_sale_deposit_liability(d,sale_id,req,4,4500,'cash');
  credit:=gen_random_uuid();
  perform private.accept_exact_deposit_return(d,sale_id,credit,product,'complete-set',1,crate,1,'A return bottle',20);
  perform private.record_owner_deposit_refund_payout(d,credit,gen_random_uuid(),4500,'cash');
 end loop;
 snapshot:=public.owner_customer_deposit_returns(d,customer,0,false);
 if not coalesce((snapshot->>'hasMore')::boolean,false) or jsonb_array_length(snapshot->'items')<>30
  or snapshot->'items' @> jsonb_build_array(jsonb_build_object('saleId',older))
  or snapshot->'items' @> jsonb_build_array(jsonb_build_object('saleId',newer))
 then raise exception 'Fixture did not place open receipts beyond the history page'; end if;
 snapshot:=public.owner_customer_deposit_returns(d,customer,0,true);
 if coalesce((snapshot->>'hasMore')::boolean,true) or jsonb_array_length(snapshot->'items')<>2
  or snapshot->'items' @> '[{"payoutRecorded":3000}]'
 then raise exception 'A fully returned receipt was offered as open: %',snapshot; end if;
 perform set_config('request.jwt.claim.sub',wrong_owner::text,true);
 if public.can_view_customer_deposit_returns(d)
 then raise exception 'Other depot could view the deposit screen'; end if;
 begin
  perform public.owner_customer_deposit_returns(d,customer);
  raise exception 'Other depot received customer deposit receipts';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.owner_customer_deposit_returns(uuid,uuid,integer,boolean)','execute')
 then raise exception 'Signed-out user can read deposit receipts'; end if;
end $receipt_view$;
