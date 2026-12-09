-- Disposable fixture only; no connection to a hosted database.
begin;
insert into auth.users(id) values
 ('a7300000-0000-4000-8000-000000000001'),
 ('a7300000-0000-4000-8000-000000000002'),
 ('a7300000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id)
 values ('a7300000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('a7300000-0000-4000-9000-000000000001','active'),
 ('a7300000-0000-4000-9000-000000000002','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('a7300000-0000-4000-9000-000000000001','a7300000-0000-4000-8000-000000000002','active','owner'),
 ('a7300000-0000-4000-9000-000000000002','a7300000-0000-4000-8000-000000000003','active','owner');
insert into public.business_profiles(business_id,name,address,phone)
 values ('a7300000-0000-4000-9000-000000000001','Disposable checkout depot','Test Road, Lagos','08000000001');

-- These are synthetic stock fixtures only. Re-enable the actual write
-- guards before any owner-level status or sale calls.
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.customers disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
 values ('a7300000-0000-4000-9000-000000000031','a7300000-0000-4000-9000-000000000001','A return crate','NBL',20);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active)
 values ('a7300000-0000-4000-9000-000000000041','a7300000-0000-4000-9000-000000000001','Star Radler','45 cl',20,8000,4000,2000,
 500,true,'NBL','A return crate','A return bottle','a7300000-0000-4000-9000-000000000031',true);
insert into public.customers(id,name,phone,business_id,empties_deposit_required)
 values ('a7300000-0000-4000-9000-000000000051','Demo Customer','08000000051','a7300000-0000-4000-9000-000000000001',false);
insert into public.stock(product_id,total_bottles,business_id)
 values ('a7300000-0000-4000-9000-000000000041',800,'a7300000-0000-4000-9000-000000000001');
-- Second independent exact product for stale-rate isolation assertions.
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
 values ('a7300000-0000-4000-9000-000000000032','a7300000-0000-4000-9000-000000000001','B return crate','NBL',12);
insert into public.products(id,business_id,name,size,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,
 bottle_price,bottles_returnable,empty_family,crate_type,bottle_type,crate_type_id,is_active,catalogue_product_id)
 values ('a7300000-0000-4000-9000-000000000042','a7300000-0000-4000-9000-000000000001','Goldberg','60 cl',12,6000,3000,1500,
 500,true,'NBL','B return crate','B return bottle','a7300000-0000-4000-9000-000000000032',true,
 (select id from public.product_catalogue where image_path='first-party/goldberg-60cl.webp' limit 1));
insert into public.stock(product_id,total_bottles,business_id)
 values ('a7300000-0000-4000-9000-000000000042',480,'a7300000-0000-4000-9000-000000000001');
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.customers enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;


update private.business_sales_gate set enabled=true where singleton;
do $verify_charge$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 other constant uuid:='a7300000-0000-4000-9000-000000000002';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong_owner constant uuid:='a7300000-0000-4000-8000-000000000003';
 req constant uuid:='a7300000-0000-4000-9000-000000000061';
 sale uuid; q jsonb;
begin
 perform set_config('request.jwt.claim.sub',owner::text,true);
 perform private.save_owner_depot_deposit_terms(d,0,100,
  '[{"crateTypeId":"a7300000-0000-4000-9000-000000000031","completeAmount":3000,"crateOnlyAmount":1000}]');
 q:=public.save_business_sale_v2(
  d,req,'a7300000-0000-4000-9000-000000000051',current_date,7500,'cash',
  '[{"productId":"a7300000-0000-4000-9000-000000000041","quantity":{"crates":1,"fraction":0,"bottles":0},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"a7300000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":800},"cratesTaken":1,"returnedCrates":0,"returnedBottles":0}]',
  '[]','[]');
 sale:=(q->>'id')::uuid;
 begin
  perform private.record_sale_deposit_liability(d,sale,req,1,3000,'cash');
  raise exception 'Charge worked without a checkout transaction context';
 exception when insufficient_privilege then null; end;
 -- Simulate the future hook at the end of the authoritative sale writer.
 perform set_config('depotflow.business_sale_business_id',d::text,true);
 perform set_config('depotflow.business_sale_actor_id',owner::text,true);
 perform set_config('depotflow.business_sale_request_id',req::text,true);
 begin
  perform private.record_sale_deposit_liability(d,sale,req,1,2999,'cash');
  raise exception 'Wrong deposit amount accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.record_sale_deposit_liability(d,sale,req,2,3000,'cash');
  raise exception 'Wrong rate revision accepted';
 exception when serialization_failure then null; end;
 if exists(select 1 from private.sale_deposit_liabilities) then
  raise exception 'An unsuccessful attempt left a cash liability'; end if;
 if private.record_sale_deposit_liability(d,sale,req,1,3000,'cash')<>3000
  or private.record_sale_deposit_liability(d,sale,req,1,3000,'cash')<>3000
 then raise exception 'Deposit or exact replay failed'; end if;
 begin
  perform private.record_sale_deposit_liability(d,sale,req,1,3000,'transfer');
  raise exception 'Changed replay accepted';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub',wrong_owner::text,true);
 begin
  perform private.record_sale_deposit_liability(d,sale,req,1,3000,'cash');
  raise exception 'Cross-depot charge was accepted';
 exception when insufficient_privilege then null; end;
 if not exists(select from public.sales where id=sale and business_id=d and total_amount=8000 and paid_amount=7500)
  or (select amount from public.money_owed where business_id=d) is distinct from 500
  or (select count(*) from private.sale_deposit_liabilities where business_id=d and amount=3000
    and payment_method='cash' and components @> '[{"kind":"complete-set","quantity":1,"unitAmount":3000}]')<>1
  or exists(select from private.sale_deposit_liabilities where business_id=other)
  or has_function_privilege('authenticated','private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)','execute')
 then raise exception 'Drinks, credit and the deposit did not remain separate'; end if;
end $verify_charge$;
rollback;
