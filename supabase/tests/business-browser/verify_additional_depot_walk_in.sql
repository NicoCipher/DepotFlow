-- Test only: fixtures have no real users, inventory or payment data.
begin;
insert into public.business_profiles(business_id,name,address,phone)
 values ('a7300000-0000-4000-9000-000000000002','Second checkout fixture','Test address','08000000002');
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
 values ('a7300000-0000-4000-9000-000000000132','a7300000-0000-4000-9000-000000000002','Fixture crate','NBL',20);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active)
 values ('a7300000-0000-4000-9000-000000000142','a7300000-0000-4000-9000-000000000002','Fixture drink','45cl',20,8000,4000,2000,500,
 true,'NBL','Fixture crate','Fixture bottle','a7300000-0000-4000-9000-000000000132',true);
insert into public.stock(product_id,total_bottles,business_id)
 values ('a7300000-0000-4000-9000-000000000142',20,'a7300000-0000-4000-9000-000000000002');
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;

do $test$
declare
 first constant uuid:='a7300000-0000-4000-9000-000000000001';
 depot constant uuid:='a7300000-0000-4000-9000-000000000002';
 first_owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 owner_2 constant uuid:='a7300000-0000-4000-8000-000000000003';
 product constant uuid:='a7300000-0000-4000-9000-000000000142';
 req constant uuid:='a7300000-0000-4000-9000-000000000200';
 lines jsonb;
 returned jsonb:='[{"bottleType":"Fixture bottle","quantity":1}]';
 receipt jsonb;
begin
 if exists(select from private.additional_depot_checkout)
    or has_table_privilege('authenticated','private.additional_depot_checkout','INSERT')
    or has_table_privilege('service_role','private.additional_depot_checkout','UPDATE')
    or has_function_privilege('authenticated','private.lock_full_checkout_pilot(uuid)','EXECUTE')
    or has_function_privilege('anon','public.depot_original_checkout_access(uuid)','EXECUTE')
    or exists(select from public.customers where business_id=depot)
 then raise exception 'Expected empty rollout, locked management and zero customers'; end if;
 update private.full_checkout_pilot set business_id=first,enabled=true where singleton;
 perform set_config('request.jwt.claim.sub',owner_2::text,true);
 if public.depot_original_checkout_access(depot)<>'not_selected' or public.can_record_walk_in_sale(depot)
 then raise exception 'Second depot opened without enrollment'; end if;
 begin
  insert into private.additional_depot_checkout(business_id,enabled) values(depot,true);
  raise exception 'Enrollment without a recorded activation was accepted';
 exception when foreign_key_violation then null; end;
 insert into private.business_opening_activations(business_id,request_id,actor_id,review_request_id,review_token,snapshot)
 values(depot,gen_random_uuid(),owner_2,gen_random_uuid(),repeat('a',32),'{}');
 insert into private.additional_depot_checkout(business_id) values(depot);
 if public.depot_original_checkout_access(depot)<>'paused' or public.can_record_walk_in_sale(depot)
 then raise exception 'Recorded activation alone started checkout'; end if;
 update private.additional_depot_checkout set enabled=true where business_id=depot;
 perform set_config('request.jwt.claim.sub',first_owner::text,true);
 if public.depot_original_checkout_access(first)<>'ready'
 or public.depot_original_checkout_access(depot)<>'not_selected' or public.can_record_walk_in_sale(depot)
 then raise exception 'Existing pilot changed or cross-depot access escaped'; end if;
 perform set_config('request.jwt.claim.sub',owner_2::text,true);
 if public.depot_original_checkout_access(depot)<>'ready' or not public.can_record_walk_in_sale(depot)
 or public.can_record_walk_in_sale(first)
 then raise exception 'Reviewed second depot lacks its own walk-in capability'; end if;
 select jsonb_build_array(jsonb_build_object(
  'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',1),
  'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
    'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,
    'bottleType',p.bottle_type,'stock',20),'cratesTaken',0,'returnedCrates',0,'returnedBottles',1))
 into strict lines from public.products p where p.id=product;
 receipt:=public.save_walk_in_sale(depot,req,current_date,500,'cash',lines,'[]',returned);
 if not receipt @> '{"total":500,"paid":500,"owing":0,"customer":null}'
 or public.save_walk_in_sale(depot,req,current_date,500,'cash',lines,'[]',returned) is distinct from receipt
 or (select total_bottles from public.stock where business_id=depot and product_id=product)<>19
 or exists(select from public.customers where business_id=depot)
 or not exists(select from public.sales where business_id=depot and request_id=req and customer_id is null)
 then raise exception 'First walk-in sale/retry did not preserve exactly one sale and stock unit'; end if;
 update private.business_sales_gate set enabled=true where singleton;
 if public.depot_original_checkout_access(depot)<>'paused' or private.lock_full_checkout_pilot(depot)
 then raise exception 'The broad sales switch must stop additional checkout'; end if;
 update private.business_sales_gate set enabled=false where singleton;
 update private.additional_depot_checkout set enabled=false where business_id=depot;
 if public.depot_original_checkout_access(depot)<>'paused' or private.lock_full_checkout_pilot(depot)
 then raise exception 'Closing this depot did not block fresh writes'; end if;
 perform set_config('request.jwt.claim.sub',first_owner::text,true);
 if public.depot_original_checkout_access(first)<>'ready'
 then raise exception 'Closing second depot affected the original pilot'; end if;
end $test$;
rollback;
