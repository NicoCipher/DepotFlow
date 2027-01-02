savepoint loose_combined;
-- Disposable rollback-only fixture: invoke the ordinary sale writer installed
-- by check-paused-package.mjs. No real depot, public RPC grant or live SQL.
insert into auth.users(id) values
 ('cec00000-0000-4000-8000-000000000001'),
 ('cec00000-0000-4000-8000-000000000002'),
 ('cec00000-0000-4000-8000-000000000003');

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
-- Add a physical carrier that is NOT the drink's packaging identity.
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
values ('cec00000-0000-4000-8000-000000000032','cec00000-0000-4000-8000-000000000011',
        'Fixture NB 20','NB',20,false);
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.empty_crate_stock(business_id,crate_type_id,crate_type,quantity)
values ('cec00000-0000-4000-8000-000000000011','cec00000-0000-4000-8000-000000000032','Fixture NB 20',5);
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;


do $case$
declare
 d constant uuid:='cec00000-0000-4000-8000-000000000011';
 c constant uuid:='cec00000-0000-4000-8000-000000000022';
 drink constant uuid:='cec00000-0000-4000-8000-000000000041';
 drink_crate constant uuid:='cec00000-0000-4000-8000-000000000031';
 carrier constant uuid:='cec00000-0000-4000-8000-000000000032';
 req constant uuid:='cec00000-0000-4000-8000-000000000219';
 rev bigint; lines jsonb; selection jsonb; saved jsonb; recovered jsonb; token uuid;
 rc jsonb:=jsonb_build_array(jsonb_build_object('crateTypeId',drink_crate,'quantity',1));
 rb jsonb:='[{"bottleType":"Trophy 60cl","quantity":12}]';
 agreement jsonb:='{"pricing":"fixed","refundPolicy":"per-piece"}';
begin
 update private.business_crate_count_gate set enabled=true;
 update private.business_bottle_count_gate set enabled=true;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set business_id=d,enabled=true,price_version='exact-naira5-per-line-v5' where singleton;
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 rev:=(private.save_owner_depot_deposit_terms(d,rev,500,jsonb_build_array(
 jsonb_build_object('crateTypeId',drink_crate,'completeAmount',9000,'crateOnlyAmount',3000),
 jsonb_build_object('crateTypeId',carrier,'completeAmount',12500,'crateOnlyAmount',2500)))->>'revision')::bigint;
 lines:=jsonb_build_array(jsonb_build_object('productId',drink,
 'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',2),
 'expected',jsonb_build_object('full',12000,'half',6000,'quarter',3000,'bottle',1000,'size',12,'crate',drink_crate,
 'returnable',true,'bottleType','Trophy 60cl','stock',48),'cratesTaken',1,'returnedCrates',1,'returnedBottles',12,
 'mode','wholesale','loosePriceMode','retail','priceVersion','exact-naira5-per-line-v5','quotedTotalKobo','1400000'));
 selection:=jsonb_build_array(jsonb_build_object('crateTypeId',carrier,'family','NB','pocketCount',20,'quantity',1,'observedAvailable',5));
 saved:=public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(d,req,c,current_date,14000,'cash',lines,rc,rb,selection,rev,3500,'cash',agreement);
 if not saved @> '{"total":14000,"paid":14000,"owing":0}'::jsonb
 or (select total_bottles from public.stock where business_id=d and product_id=drink)<>34
 or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=carrier)<>4
 or (select quantity from public.bottle_obligations where business_id=d and customer_id=c and bottle_type='Trophy 60cl')<>2
 or (select count(*) from public.sale_items where sale_id=(saved->>'id')::uuid)<>1
 then raise exception 'Marked carry-deposit stock or amounts mismatch'; end if;
 if public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(d,req,c,current_date,14000,'cash',lines,rc,rb,selection,rev,3500,'cash',agreement) is distinct from saved
 then raise exception 'Marked carry-deposit retry mismatch'; end if;
 update private.full_checkout_pilot set enabled=false where singleton;
 recovered:=public.check_business_deposit_sale_request(d,req,false);
 if not recovered @> jsonb_build_object('status','saved','saleId',saved->>'id','looseRetailItems',jsonb_build_array(jsonb_build_object('productId',drink,'looseRetailPricing',jsonb_build_object('crates',1,'crateRate',12000,'bottles',2,'bottleRate',1000,'rounding',0)))) then raise exception 'Marked carry-deposit recovery mismatch'; end if;
 select verification_token into token from public.sales where id=(saved->>'id')::uuid;
 if not public.verify_receipt(token) @> '{"items":[{"looseRetailPricing":{"crates":1,"crateRate":12000,"bottles":2,"bottleRate":1000,"rounding":0}}],"refundable_deposit":{"amount":3500}}'::jsonb then raise exception 'Marked carry deposit public receipt mismatch'; end if;
end $case$;
rollback to savepoint loose_combined; release savepoint loose_combined;
