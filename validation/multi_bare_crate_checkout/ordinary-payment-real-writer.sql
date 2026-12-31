-- Disposable rollback-only fixture: invoke the ordinary sale writer installed
-- by check-paused-package.mjs. No real depot, public RPC grant or live SQL.
begin;
insert into auth.users(id) values
 ('cec00000-0000-4000-8000-000000000001'),
 ('cec00000-0000-4000-8000-000000000002'),
 ('cec00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('cec00000-0000-4000-8000-000000000003');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('cec00000-0000-4000-8000-000000000011','active'),
 ('cec00000-0000-4000-8000-000000000012','active');
insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('cec00000-0000-4000-8000-000000000011','cec00000-0000-4000-8000-000000000001','owner','active'),
 ('cec00000-0000-4000-8000-000000000012','cec00000-0000-4000-8000-000000000002','owner','active');
insert into public.business_profiles(business_id,name) values
 ('cec00000-0000-4000-8000-000000000011','Disposable carry crate depot');
select set_config('request.jwt.claim.sub','cec00000-0000-4000-8000-000000000001',true);
insert into public.customers(id,business_id,name,phone,empties_deposit_required) values
 ('cec00000-0000-4000-8000-000000000021','cec00000-0000-4000-8000-000000000011','Fixture buyer','08000000000',false),
 ('cec00000-0000-4000-8000-000000000022','cec00000-0000-4000-8000-000000000011','Fixture deposit buyer','08000000002',true);
update private.business_assortment_setup_gate set enabled=true;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy) values
 ('cec00000-0000-4000-8000-000000000031','cec00000-0000-4000-8000-000000000011','IB 12','International Breweries',12,false);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family)
 values ('cec00000-0000-4000-8000-000000000041','cec00000-0000-4000-8000-000000000011','Fixture Trophy',12,12000,6000,3000,1000,true,'Trophy 60cl','cec00000-0000-4000-8000-000000000031','International Breweries');
-- Synthetic opening stock only; restore the usual checks before attempting a sale.
alter table public.stock disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.stock(product_id,total_bottles,business_id) values
 ('cec00000-0000-4000-8000-000000000041',48,'cec00000-0000-4000-8000-000000000011');
insert into public.empty_crate_stock(business_id,crate_type_id,crate_type,quantity)
 values ('cec00000-0000-4000-8000-000000000011','cec00000-0000-4000-8000-000000000031','IB 12',5);
alter table public.stock enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
do $test$
declare
 depot constant uuid:='cec00000-0000-4000-8000-000000000011';
 owner_id constant uuid:='cec00000-0000-4000-8000-000000000001';
 outsider constant uuid:='cec00000-0000-4000-8000-000000000002';
 customer constant uuid:='cec00000-0000-4000-8000-000000000021';
 crate constant uuid:='cec00000-0000-4000-8000-000000000031';
 drink constant uuid:='cec00000-0000-4000-8000-000000000041';
 idx integer; paid integer; method text; request uuid; lines jsonb; selection jsonb;
 receipt jsonb; retry jsonb; expected_tenders jsonb; stock_before integer;
begin
 if private.business_sale_write_allowed(depot,owner_id) is distinct from false then
   raise exception 'Fixture must start paused';
 end if;
 -- This local transaction alone enrolls its synthetic depot in the existing pilot.
 update private.full_checkout_pilot set enabled=true,business_id=depot where singleton;
 for idx in 0..3 loop
   method:=(array['cash','transfer','pos','not_recorded'])[idx+1];
   paid:=(array[8000,3000,8000,0])[idx+1];
   request:=('cec00000-0000-4000-8000-'||lpad((101+idx)::text,12,'0'))::uuid;
   stock_before:=48-idx*8;
   lines:=jsonb_build_array(jsonb_build_object('productId',drink,
    'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',8),
    'expected',jsonb_build_object('full',12000,'half',6000,'quarter',3000,'bottle',1000,'size',12,'crate',crate,
       'returnable',true,'bottleType','Trophy 60cl','stock',stock_before),
    'cratesTaken',0,'returnedCrates',0,'returnedBottles',0));
   selection:=jsonb_build_array(jsonb_build_object('crateTypeId',crate,'family','International Breweries',
       'pocketCount',12,'quantity',1,'observedAvailable',5-idx));
   receipt:=public.owner_save_checkout_ordinary_with_bare_crates(depot,request,customer,current_date,paid,method,
      lines,'[]','[]',selection,false);
   expected_tenders:=case when paid=0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method',method,'amount',paid)) end;
   if receipt->'extraEmptyCrates' is distinct from selection or receipt->'tenders' is distinct from expected_tenders
      or (receipt->>'paid')::int is distinct from paid or (receipt->>'total')::int is distinct from 8000
      or (select total_bottles from public.stock where business_id=depot and product_id=drink)<>stock_before-8
      or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=crate)<>4-idx
      or (select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=crate)<>idx+1
      or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer and bottle_type='Trophy 60cl')<>(idx+1)*8
      or exists(select from public.sale_tender_legs where sale_id=(receipt->>'id')::uuid)
   then raise exception 'Ordinary carry crate sale did not match the stock, debt and payment: %',receipt; end if;
   retry:=public.owner_save_checkout_ordinary_with_bare_crates(depot,request,customer,current_date,paid,method,
      lines,'[]','[]',selection,false);
   if retry is distinct from receipt or (select count(*) from public.sales where business_id=depot)<>idx+1
      or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=crate)<>4-idx
      or private.check_checkout_split_with_bare_crates(depot,request) is distinct from
         jsonb_build_object('status','saved','saleId',(receipt->>'id')::uuid,'extraEmptyCrates',selection,'tenders',expected_tenders)
   then raise exception 'Exact replay/recovery failed'; end if;
 end loop;
 if (select amount from public.money_owed where business_id=depot and customer_id=customer)<>13000
 then raise exception 'Money still owing differs from real payments'; end if;
 -- Named customers who require a deposit must not bypass that rule through this experiment.
 if has_function_privilege('anon','public.owner_save_checkout_ordinary_with_bare_crates(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE')
   or has_function_privilege('service_role','public.owner_save_checkout_ordinary_with_bare_crates(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE')
   or not has_function_privilege('authenticated','public.owner_save_checkout_ordinary_with_bare_crates(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE')
 then raise exception 'Unexpected ordinary carry crate RPC grants'; end if;
 begin
   perform public.owner_save_checkout_ordinary_with_bare_crates(depot,'cec00000-0000-4000-8000-000000000108','cec00000-0000-4000-8000-000000000022',current_date,8000,'cash',
      jsonb_set(lines,'{0,expected,stock}','16'::jsonb),'[]','[]',jsonb_set(selection,'{0,observedAvailable}','1'::jsonb),false);
   raise exception 'Deposit-required buyer could bypass deposit';
 exception when invalid_parameter_value then
   if sqlerrm<>'Carry crates with a required deposit need separate review.' then raise; end if;
 end;
 -- Stale carry selection cannot be saved after changing every drink to a whole crate.
 begin
   perform public.owner_save_checkout_ordinary_with_bare_crates(depot,'cec00000-0000-4000-8000-000000000109',customer,current_date,12000,'cash',
      jsonb_set(jsonb_set(lines,'{0,expected,stock}','16'::jsonb),'{0,quantity}','{"crates":1,"fraction":0,"bottles":0}'::jsonb),
      '[]','[]',jsonb_set(selection,'{0,observedAvailable}','1'::jsonb),false);
   raise exception 'Stale carry selection accepted for a whole-crate sale';
 exception when invalid_parameter_value then
   if sqlerrm<>'Review extra carry crates after changing the drinks to whole crates.' then raise; end if;
 end;
 -- A stale reviewed crate must roll back every portion of the actual sale.
 request:='cec00000-0000-4000-8000-000000000106';
 lines:=jsonb_set(lines,'{0,expected,stock}','16'::jsonb);
 selection:=jsonb_set(selection,'{0,observedAvailable}','2'::jsonb);
 begin
  perform public.owner_save_checkout_ordinary_with_bare_crates(depot,request,customer,current_date,8000,'cash',
     lines,'[]','[]',selection,false);
  raise exception 'Stale crate quote accepted';
 exception when serialization_failure then null; end;
 if (select count(*) from public.sales where business_id=depot)<>4
    or (select total_bottles from public.stock where business_id=depot and product_id=drink)<>16
    or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=crate)<>1
    or (select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=crate)<>4
    or (select quantity from public.bottle_obligations where business_id=depot and customer_id=customer and bottle_type='Trophy 60cl')<>32
    or (select amount from public.money_owed where business_id=depot and customer_id=customer)<>13000
 then raise exception 'Stale crate quote partially saved'; end if;
 request:='cec00000-0000-4000-8000-000000000104';
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 if private.check_checkout_split_with_bare_crates(depot,request) is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Cross-depot recovery exposed receipt'; end if;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 update private.full_checkout_pilot set enabled=false,business_id=null where singleton;
 if private.check_checkout_split_with_bare_crates(depot,request)->>'status' is distinct from 'saved'
 then raise exception 'Saved carry crate receipt cannot be recovered on pause'; end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 if private.check_checkout_split_with_bare_crates(depot,request) is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Paused recovery revealed a different owner receipt'; end if;
end;
$test$;
rollback;
