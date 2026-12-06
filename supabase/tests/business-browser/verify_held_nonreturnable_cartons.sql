-- Disposable migration replay only. Rehearsal runner expands the install marker.
begin;
set local depotflow.carton_rehearsal='disposable-only';
-- INSTALL_CARTON_EXPERIMENT
insert into auth.users(id) values
 ('ab94c000-0000-4000-8000-000000000001'),('ab94c000-0000-4000-8000-000000000002'),('ab94c000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('ab94c000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('ab94c000-0000-4000-9000-000000000001','setup'),('ab94c000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab94c000-0000-4000-9000-000000000001','ab94c000-0000-4000-8000-000000000002','active','owner'),
 ('ab94c000-0000-4000-9000-000000000002','ab94c000-0000-4000-8000-000000000003','active','owner');
insert into public.business_profiles(business_id,name,address,phone) values
 ('ab94c000-0000-4000-9000-000000000001','Carton A','1 A Road, Lagos','08000890021'),
 ('ab94c000-0000-4000-9000-000000000002','Carton B','2 B Road, Lagos','08000890022');
alter table public.customers disable trigger legacy_scope_business_write;
insert into public.customers(id,name,phone,business_id,empties_deposit_required) values
 ('ab94c000-0000-4000-9000-000000000011','A Customer','08000890051','ab94c000-0000-4000-9000-000000000001',true),
 ('ab94c000-0000-4000-9000-000000000012','B Customer','08000890052','ab94c000-0000-4000-9000-000000000002',true);
alter table public.customers enable trigger legacy_scope_business_write;

select set_config('carton.catalogue_a',(select id::text from public.product_catalogue where name='Amstel Can'),true);
select set_config('carton.catalogue_b',(select id::text from public.product_catalogue where name='Malta Can'),true);
update private.business_assortment_setup_gate set enabled=true;
update private.business_physical_opening_gate set enabled=true;
update private.business_product_stock_count_gate set enabled=true;
update private.business_cost_history_gate set enabled=true;
update private.depot_bulk_drink_gate set enabled=true,business_id='ab94c000-0000-4000-9000-000000000001';
set local role authenticated;
do $stage$ declare
 depot constant uuid:='ab94c000-0000-4000-9000-000000000001';
 sku uuid:=current_setting('carton.catalogue_a')::uuid;
 sel uuid; line jsonb; plan jsonb; posted jsonb;
begin
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000002',true);
 perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_build_object('id',sku,'full',2,'loose',30,'packKind','carton_cans','packSize',24)));
 sel:=(public.save_depot_opening_drink_selection(depot,null,array[sku])->>'revision')::uuid;
 perform public.save_depot_opening_returns(depot,1,null,'{"NB":{},"IB":{},"GN":{}}');
 line:=jsonb_build_object('id',sku,'revision',null,'kind','carton_cans','units',24,'cost',12500,'selling',13000,'loose',550);
 perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(line));
 plan:=public.held_stage_carton(depot,sku);
 if not plan @> '{"state":"ready","pack":24,"full":2,"loose":30,"cost":12500,"price":13000,"loosePrice":550}'::jsonb then
   raise exception 'Wrong carton plan: %',plan;
 end if;
 begin
   perform public.held_stage_carton(depot,sku,'bogus'); raise exception 'Bad token accepted';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000003',true);
 begin
   perform public.held_stage_carton(depot,sku,plan->>'reviewToken'); raise exception 'Wrong owner accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000002',true);
 posted:=public.held_stage_carton(depot,sku,plan->>'reviewToken');
 if not posted @> '{"state":"posted"}' or posted is distinct from public.held_stage_carton(depot,sku,plan->>'reviewToken')
 then raise exception 'Stage/replay not identical: %',posted; end if;
 perform set_config('carton.a',posted->>'productId',true);
end $stage$;
reset role;
update private.depot_bulk_drink_gate set enabled=true,business_id='ab94c000-0000-4000-9000-000000000002';
set local role authenticated;
do $stage$ declare
 depot constant uuid:='ab94c000-0000-4000-9000-000000000002';
 sku uuid:=current_setting('carton.catalogue_b')::uuid;
 sel uuid; line jsonb; plan jsonb; posted jsonb;
begin
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000003',true);
 perform public.save_depot_bulk_drink_counts(depot,jsonb_build_array(jsonb_build_object('id',sku,'full',2,'loose',0,'packKind','carton_cans','packSize',24)));
 sel:=(public.save_depot_opening_drink_selection(depot,null,array[sku])->>'revision')::uuid;
 perform public.save_depot_opening_returns(depot,1,null,'{"NB":{},"IB":{},"GN":{}}');
 line:=jsonb_build_object('id',sku,'revision',null,'kind','carton_cans','units',24,'cost',null,'selling',13000,'loose',null);
 perform public.save_depot_opening_price_drafts(depot,sel,jsonb_build_array(line));
 plan:=public.held_stage_carton(depot,sku);
 if not plan @> '{"state":"ready","pack":24,"full":2,"loose":0,"cost":null,"price":13000,"loosePrice":null}'::jsonb then
   raise exception 'Wrong carton plan: %',plan;
 end if;
 posted:=public.held_stage_carton(depot,sku,plan->>'reviewToken');
 if not posted @> '{"state":"posted"}' then raise exception 'Carton failed: %',posted; end if;
 perform set_config('carton.b',posted->>'productId',true);
end $stage$;
reset role;

do $pre$ begin
 if (select total_bottles from public.stock where product_id=current_setting('carton.a')::uuid) is distinct from 78
 or (select total_bottles from public.stock where product_id=current_setting('carton.b')::uuid) is distinct from 48
 or not exists(select 1 from public.product_cost_history where business_id='ab94c000-0000-4000-9000-000000000001'
    and catalogue_product_id=current_setting('carton.catalogue_a')::uuid and cost_price=12500)
 or exists(select 1 from public.product_cost_history where business_id='ab94c000-0000-4000-9000-000000000002')
 or exists(select 1 from public.sales) then raise exception 'Opening exact-count/no-sale invariant failed'; end if;
end $pre$;

-- Only this disposable transaction enables the existing operational pilot gate.
update private.businesses set status='active' where id in
 ('ab94c000-0000-4000-9000-000000000001','ab94c000-0000-4000-9000-000000000002');
update private.business_sales_gate set enabled=true where singleton;
set local role authenticated;
do $checkout$ declare
 depot constant uuid:='ab94c000-0000-4000-9000-000000000001';
 customer constant uuid:='ab94c000-0000-4000-9000-000000000011';
 line jsonb:=jsonb_build_object('productId',current_setting('carton.a'),
 'returnedCrates',0,'returnedBottles',0, 'quantity','{"crates":1,"fraction":0,"bottles":2}'::jsonb,
 'expected','{"full":13000,"half":null,"quarter":null,"bottle":550,"size":24,"crate":null,"returnable":false,"bottleType":null,"stock":78}'::jsonb);
 result jsonb; replay jsonb; token uuid:=gen_random_uuid(); sale_date date:=(now() at time zone 'Africa/Lagos')::date;
begin
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000002',true);
 begin
   perform public.save_business_sale_v2(depot,gen_random_uuid(),customer,sale_date,14100,'cash',jsonb_build_array(line||'{"cratesTaken":1}'::jsonb),'[]','[]');
   raise exception 'Phantom returnable crate accepted';
 exception when invalid_parameter_value then
  if sqlerrm <> 'Cartons do not accept crate or bottle returns or partial crate prices.' then raise; end if;
 end;
 begin
   perform public.save_business_sale_v2(depot,gen_random_uuid(),customer,sale_date,14100,'cash',jsonb_build_array(line||'{"returnedBottles":1}'::jsonb),'[]','[]');
   raise exception 'Phantom returnable can accepted';
 exception when invalid_parameter_value then
  if sqlerrm <> 'Cartons do not accept crate or bottle returns or partial crate prices.' then raise; end if;
 end;
 begin
   perform public.save_business_sale_v2(depot,gen_random_uuid(),customer,sale_date,14100,'cash',
     jsonb_build_array(jsonb_set(line,'{quantity,fraction}','1')),'[]','[]');
   raise exception 'Partial-crate pricing applied to carton';
 exception when invalid_parameter_value then
  if sqlerrm <> 'Cartons do not accept crate or bottle returns or partial crate prices.' then raise; end if;
 end;
 result:=public.save_business_sale_v2(depot,token,customer,sale_date,14100,'cash',jsonb_build_array(line),'[]','[]');
 replay:=public.save_business_sale_v2(depot,token,customer,sale_date,14100,'cash',jsonb_build_array(line),'[]','[]');
 if result->>'id' is null or result->>'id' is distinct from replay->>'id' then
   raise exception 'Sale idempotency: %, %',result,replay; end if;
end $checkout$;
do $checkout$ declare
 depot constant uuid:='ab94c000-0000-4000-9000-000000000002';
 customer constant uuid:='ab94c000-0000-4000-9000-000000000012';
 line jsonb:=jsonb_build_object('productId',current_setting('carton.b'),
 'returnedCrates',0,'returnedBottles',0, 'quantity','{"crates":1,"fraction":0,"bottles":1}'::jsonb,
 'expected','{"full":13000,"half":null,"quarter":null,"bottle":null,"size":24,"crate":null,"returnable":false,"bottleType":null,"stock":48}'::jsonb);
 sale_date date:=(now() at time zone 'Africa/Lagos')::date;
begin
 perform set_config('request.jwt.claim.sub','ab94c000-0000-4000-8000-000000000003',true);
 begin
   perform public.save_business_sale_v2(depot,gen_random_uuid(),customer,sale_date,13550,'cash',jsonb_build_array(line),'[]','[]');
   raise exception 'Unsupplied loose price synthesized';
 exception when invalid_parameter_value then
  if sqlerrm <> 'A price is missing. Review the sale.' then raise; end if;
 end;
 line:=jsonb_set(line,'{quantity,bottles}','0');
 perform public.save_business_sale_v2(depot,gen_random_uuid(),customer,sale_date,13000,'cash',jsonb_build_array(line),'[]','[]');
end $checkout$;
reset role;
do $post$ begin
 if (select total_bottles from public.stock where product_id=current_setting('carton.a')::uuid) is distinct from 52
 or (select total_bottles from public.stock where product_id=current_setting('carton.b')::uuid) is distinct from 24
 or (select count(*) from public.sale_items where crate_type_id is null and crates_out=0
     and crates_returned=0 and bottles_returned=0 and whole_crates=1 and total_bottles in (24,26))<>2
 or exists(select 1 from public.crate_obligations) or exists(select 1 from public.bottle_obligations)
 or exists(select 1 from public.empty_crate_stock) or (select count(*) from public.sales)<>2 then
   raise exception 'Wrong stock, sale lines or unintended return/deposit obligations';
 end if;
end $post$;
rollback;
