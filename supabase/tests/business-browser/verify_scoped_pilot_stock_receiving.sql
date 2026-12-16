-- Synthetic 24-pocket fixture only. Roll back all writes after the test.
begin;
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
alter table public.empty_bottle_stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
 values ('a7300000-0000-4000-9000-000000000233','a7300000-0000-4000-9000-000000000001','Test Guinness 24','Guinness',24);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active)
 values ('a7300000-0000-4000-9000-000000000243','a7300000-0000-4000-9000-000000000001','Test Malta','33 cl',24,15000,
 850,true,'Guinness','Test Guinness 24','Test Malta bottle','a7300000-0000-4000-9000-000000000233',true);
insert into public.stock(product_id,business_id,total_bottles)
 values ('a7300000-0000-4000-9000-000000000243','a7300000-0000-4000-9000-000000000001',9);
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
 values ('a7300000-0000-4000-9000-000000000233','a7300000-0000-4000-9000-000000000001','Test Guinness 24',29);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottles_returnable,crate_type_id,is_active)
 values ('a7300000-0000-4000-9000-000000000245','a7300000-0000-4000-9000-000000000001',
 'Test cans',24,12000,false,'a7300000-0000-4000-9000-000000000233',true);
insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
 values ('a7300000-0000-4000-9000-000000000001','Test Malta bottle',20);
alter table public.empty_bottle_stock enable trigger legacy_scope_business_write;
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;

do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 second_depot constant uuid:='a7300000-0000-4000-9000-000000000002';
 own constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 product constant uuid:='a7300000-0000-4000-9000-000000000243';
 crate constant uuid:='a7300000-0000-4000-9000-000000000233';
 req constant uuid:='a7300000-0000-4000-9000-000000000244';
 day date:=(now() at time zone 'Africa/Lagos')::date-1;
 saved jsonb;
 pack_saved jsonb;
 pack_lines jsonb;
 pack_request uuid:=gen_random_uuid();
 before_sales bigint;
 before_payments bigint;
begin
 if (select enabled from private.business_receiving_gate where singleton) then raise exception 'Global receiving must stay off'; end if;
 select count(*) into before_sales from public.sales where business_id=d;
 select count(*) into before_payments from public.customer_payments where business_id=d;
 update private.full_checkout_pilot set business_id=d,enabled=true where singleton;
 perform set_config('request.jwt.claim.sub',other,true);
 if public.can_receive_business_stock(d) or public.can_receive_business_stock(second_depot) then
  raise exception 'Unselected owner has receiving access';
 end if;
 begin
  perform public.receive_business_stock(d,req,product,3,9,29,24,crate,day);
  raise exception 'Unselected owner posted stock';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',own,true);
 if not public.can_receive_business_stock(d) then raise exception 'Selected owner has no receiving access'; end if;
 begin
  perform public.receive_business_stock(d,req,product,3,8,29,24,crate,day);
  raise exception 'Stale stock was accepted';
 exception when invalid_parameter_value then null; end;
 saved:=public.receive_business_stock(d,req,product,3,9,29,24,crate,day);
 if not saved @> '{"stock_after":81,"empties_after":26}'
   or public.receive_business_stock(d,req,product,3,9,29,24,crate,day) is distinct from saved
   or (select total_bottles from public.stock where business_id=d and product_id=product)<>81
   or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>26
   or (select count(*) from public.stock_movements where business_id=d and request_id=req and business_date=day and quantity_change=72 and movement_type='receive')<>1
   or (select count(*) from private.stock_receipts where business_id=d and request_id=req and business_date=day)<>1
   or exists(select 1 from private.pilot_stock_receive_context)
   or (select count(*) from public.sales where business_id=d)<>before_sales
   or (select count(*) from public.customer_payments where business_id=d)<>before_payments
 then raise exception 'Wrong stock, empties, date, unrelated records, or replay'; end if;
 pack_lines:=jsonb_build_array(jsonb_build_object(
   'product_id','a7300000-0000-4000-9000-000000000245','crates',2,
   'cost_per_crate',9000,'expected_stock',0,'expected_empties',0,'expects_empties',false,
   'bottles_per_crate',24,'crate_type_id',crate));
 pack_saved:=public.record_stock_delivery(d,pack_request,day,pack_lines);
 if pack_saved->>'total'<>'18000'
   or public.record_stock_delivery(d,pack_request,day,pack_lines) is distinct from pack_saved
   or (select total_bottles from public.stock where business_id=d and product_id='a7300000-0000-4000-9000-000000000245')<>48
   or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>26
   or exists(select 1 from private.pilot_stock_receive_context)
 then raise exception 'Scoped purchase did not add the stock-out pack once without using empties'; end if;
 pack_lines:=jsonb_build_array(jsonb_build_object(
   'product_id',product,'crates',0,'loose_bottles',12,
   'cost_per_crate',13201,'expected_stock',81,'expected_empties',26,'expects_empties',true,
   'extra_crates_out',1,'empty_bottles_out',5,'expected_empty_bottles',20,
   'bottles_per_crate',24,'crate_type_id',crate));
 pack_request:=gen_random_uuid();
 pack_saved:=public.record_stock_delivery(d,pack_request,day,pack_lines);
 if (pack_saved->>'total')::numeric<>6600.50
   or public.record_stock_delivery(d,pack_request,day,pack_lines) is distinct from pack_saved
   or (select total_bottles from public.stock where business_id=d and product_id=product)<>93
   or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>25
   or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='Test Malta bottle')<>15
   or exists(select 1 from private.purchase_empty_out_context)
   or exists(select 1 from private.pilot_stock_receive_context)
 then raise exception 'Scoped half crate caused incorrect stock or cost'; end if;
 update private.full_checkout_pilot set enabled=false where singleton;
 if public.can_receive_business_stock(d) then raise exception 'Paused pilot still exposes receiving'; end if;
 begin
  perform public.receive_business_stock(d,gen_random_uuid(),product,1,93,26,24,crate,day);
  raise exception 'Paused pilot still records stock';
 exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
