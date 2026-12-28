-- Disposable PostgreSQL only. Synthetic dates and customers; all writes roll back.
begin;

insert into auth.users(id) values
 ('91000000-0000-4000-8000-000000000001'),
 ('91000000-0000-4000-8000-000000000002'),
 ('91000000-0000-4000-8000-000000000003');

insert into private.shop_owner(user_id)
values ('91000000-0000-4000-8000-000000000001');

insert into private.businesses(id,status,legacy_singleton) values
 ('91000000-0000-4000-9000-000000000001','active',true),
 ('91000000-0000-4000-9000-000000000011','setup',null),
 ('91000000-0000-4000-9000-000000000022','setup',null);

insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('91000000-0000-4000-9000-000000000001','91000000-0000-4000-8000-000000000001','owner','active'),
 ('91000000-0000-4000-9000-000000000011','91000000-0000-4000-8000-000000000002','owner','active'),
 ('91000000-0000-4000-9000-000000000022','91000000-0000-4000-8000-000000000003','owner','active');

insert into public.business_profiles(business_id,name,address,phone) values
 ('91000000-0000-4000-9000-000000000011','Payment Depot A','Lagos','08000000011'),
 ('91000000-0000-4000-9000-000000000022','Payment Depot B','Abuja','08000000022');

-- Disposable test gates only. The legacy gate is enabled here solely so
-- the existing M2 customer RLS and operational guard can be exercised.
insert into private.legacy_write_scope_gate(singleton,business_id,enabled,enabled_at)
values(true,'91000000-0000-4000-9000-000000000001',true,pg_catalog.now());
update private.business_customer_registration_gate set enabled=true;
update private.business_customer_opening_gate set enabled=true;
do $test_gate$
begin
  if to_regclass('private.full_checkout_pilot') is not null then
    update private.business_sales_gate set enabled=false;
    update private.business_customer_payment_gate set enabled=false;
    update private.full_checkout_pilot set enabled=true,business_id='91000000-0000-4000-9000-000000000011';
  else
    update private.business_customer_payment_gate set enabled=true;
  end if;
end $test_gate$;

select pg_catalog.set_config('request.jwt.claim.sub',
 '91000000-0000-4000-8000-000000000002',true);
insert into public.customers(id,name,phone,business_id) values
 ('92000000-0000-4000-8000-000000000011','A Customer','08000000011',
  '91000000-0000-4000-9000-000000000011');
insert into public.money_owed(customer_id,amount,business_id) values
 ('92000000-0000-4000-8000-000000000011',20600,
  '91000000-0000-4000-9000-000000000011');

select pg_catalog.set_config('request.jwt.claim.sub',
 '91000000-0000-4000-8000-000000000003',true);
insert into public.customers(id,name,phone,business_id) values
 ('92000000-0000-4000-8000-000000000022','B Customer','08000000022',
  '91000000-0000-4000-9000-000000000022');
insert into public.money_owed(customer_id,amount,business_id) values
 ('92000000-0000-4000-8000-000000000022',5000,
  '91000000-0000-4000-9000-000000000022');

update private.businesses set status='active'
where id in (
 '91000000-0000-4000-9000-000000000011',
 '91000000-0000-4000-9000-000000000022'
);


-- Fixture-only seed: leave the real receipt/balance triggers active for all payment calls.
alter table public.sales disable trigger user;
insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,receipt_status,receipt_customer_name,receipt_customer_name_source) values
 ('94000000-0000-4000-8000-000000000001','91000000-0000-4000-9000-000000000011','92000000-0000-4000-8000-000000000011',10300,0,'2026-11-15','valid','A Customer','captured'),
 ('94000000-0000-4000-8000-000000000002','91000000-0000-4000-9000-000000000011','92000000-0000-4000-8000-000000000011',300,0,'2026-11-14','valid','A Customer','captured');
alter table public.sales enable trigger user;

set local role authenticated;
do $verify$
declare
  depot uuid := '91000000-0000-4000-9000-000000000011';
  customer uuid := '92000000-0000-4000-8000-000000000011';
  sale uuid := '94000000-0000-4000-8000-000000000001';
  other_sale uuid := '94000000-0000-4000-8000-000000000002';
  existing uuid;
  fresh uuid;
  linked_key uuid := '95000000-0000-4000-8000-000000000011';
  fresh_key uuid := '95000000-0000-4000-8000-000000000012';
  readback jsonb;
begin
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
  if has_table_privilege('authenticated','private.depot_sale_payments','insert')
    or has_function_privilege('anon','public.apply_depot_sale_payment(uuid,uuid,uuid,uuid,integer,date,text)','execute')
  then raise exception 'unexpected access'; end if;
  existing := (public.record_business_customer_payment(depot,gen_random_uuid(),customer,4000,'2026-11-15','transfer')->>'paymentId')::uuid;
  if jsonb_array_length(public.read_depot_sale_payments(depot,array[sale],null,sale)->'offers') <> 1
    then raise exception 'existing receipt not offered'; end if;
  if public.apply_depot_sale_payment(depot,sale,linked_key,existing,4000,null,null) is distinct from existing
    or public.apply_depot_sale_payment(depot,sale,linked_key,existing,4000,null,null) is distinct from existing
    then raise exception 'link or link replay failed'; end if;
  if (select amount from public.money_owed where business_id=depot and customer_id=customer) is distinct from 16600
    then raise exception 'link lowered money owed again'; end if;
  begin
    perform public.apply_depot_sale_payment(depot,sale,gen_random_uuid(),existing,4000,null,null);
    raise exception 'same payment accepted twice';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.apply_depot_sale_payment(depot,sale,gen_random_uuid(),null,6400,'2026-11-16','cash');
    raise exception 'overpayment against this sale accepted';
  exception when invalid_parameter_value then null; end;
  fresh := public.apply_depot_sale_payment(depot,sale,fresh_key,null,6300,'2026-11-16','cash');
  if fresh is null or public.apply_depot_sale_payment(depot,sale,fresh_key,null,6300,'2026-11-16','cash') is distinct from fresh
    then raise exception 'new payment replay failed'; end if;
  readback := public.read_depot_sale_payments(depot,array[sale,other_sale],'2026-11-15',sale);
  if (readback->'paidLater'->>sale::text)::integer is distinct from 10300
    or (readback->>'dayAmount')::integer is distinct from 4000
    or readback->'paidLater' ? other_sale::text
    or jsonb_array_length(readback->'offers') <> 0
    or (select amount from public.money_owed where business_id=depot and customer_id=customer) is distinct from 10300
    or (select paid_amount from public.sales where id=sale) is distinct from 0::numeric
    or (select count(*) from public.customer_payments where customer_id=customer) is distinct from 2::bigint
    then raise exception 'receipt, debt or day totals incorrect: %',readback; end if;
  if (public.read_depot_sale_payments(depot,array[sale],'2026-11-16',null)->>'dayAmount')::integer is distinct from 0
    then raise exception 'next-day receipt counted as a new sale'; end if;
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',true);
  begin
    perform public.read_depot_sale_payments(depot,array[sale],null,sale);
    raise exception 'foreign owner read accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.apply_depot_sale_payment(depot,sale,fresh_key,null,6300,'2026-11-16','cash');
    raise exception 'foreign replay accepted';
  exception when insufficient_privilege then null; end;
end $verify$;
-- The synthetic opening balance covers these unrelated customer payments.
do $picker$
declare
  depot uuid := '91000000-0000-4000-9000-000000000011';
  customer uuid := '92000000-0000-4000-8000-000000000011';
  sale uuid := '94000000-0000-4000-8000-000000000002';
  exact_id uuid;
  offers jsonb;
begin
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
  exact_id := (public.record_business_customer_payment(depot,gen_random_uuid(),customer,300,'2026-11-14','transfer')->>'paymentId')::uuid;
  for i in 1..25 loop
    perform public.record_business_customer_payment(depot,gen_random_uuid(),customer,301,'2026-11-15','transfer');
  end loop;
  offers := public.read_depot_sale_payments(depot,array[sale],null,sale)->'offers';
  if jsonb_array_length(offers) <> 1 or (offers->0->>'id')::uuid is distinct from exact_id
    then raise exception 'Picker should retain older eligible receipt ahead of newer oversized ones'; end if;
  perform public.apply_depot_sale_payment(depot,sale,gen_random_uuid(),exact_id,300,null,null);
  if jsonb_array_length(public.read_depot_sale_payments(depot,array[sale],null,sale)->'offers') <> 0
    then raise exception 'Settled sale should offer no receipts'; end if;
end $picker$;
reset role;
rollback;
