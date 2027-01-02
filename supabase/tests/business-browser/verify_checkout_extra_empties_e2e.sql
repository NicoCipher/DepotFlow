-- #130 / #489 disposable end-to-end RPC test (rollback only, synthetic data).
-- Exercises the authenticated public wrapper RPCs introduced by
-- candidate-checkout-extra-empties-rpc.sql for the exact Walnik scenario:
--   * buy 2 Castle Lite bottles (₦2,000 paid via Cash ₦700 + Transfer ₦1,300)
--   * return 2 unmatched Goldberg bottles (held separately, NOT usable stock)
--   * return 1 NB crate applied to eligible older NB crate debt (1 -> 0)
--   * simulate a lost save response and recover the exact same receipt
--   * verify sale, stock, customer balances, and receipt all agree
begin;

insert into auth.users(id) values
  ('bbe00000-0000-4000-8000-000000000001'),
  ('bbe00000-0000-4000-8000-000000000002'),
  ('bbe00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('bbe00000-0000-4000-8000-000000000003');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());

insert into private.businesses(id, status) values
  ('bbe00000-0000-4000-8000-000000000011', 'active'),
  ('bbe00000-0000-4000-8000-000000000012', 'active');
insert into private.business_memberships(business_id, user_id, member_kind, status) values
  ('bbe00000-0000-4000-8000-000000000011', 'bbe00000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('bbe00000-0000-4000-8000-000000000012', 'bbe00000-0000-4000-8000-000000000002', 'owner', 'active');
insert into public.business_profiles(business_id, name) values
  ('bbe00000-0000-4000-8000-000000000011', 'Disposable Depot');

select set_config('request.jwt.claim.sub', 'bbe00000-0000-4000-8000-000000000001', true);

insert into public.customers(id, business_id, name, phone) values
  ('bbe00000-0000-4000-8000-000000000021', 'bbe00000-0000-4000-8000-000000000011', 'Castle Lite Buyer', '08000000130');

update private.business_assortment_setup_gate set enabled = true;

insert into public.crate_types(id, business_id, name, empty_family, pocket_count, is_legacy) values
  ('bbe00000-0000-4000-8000-000000000031', 'bbe00000-0000-4000-8000-000000000011', 'IB 12', 'International Breweries', 12, false),
  ('bbe00000-0000-4000-8000-000000000032', 'bbe00000-0000-4000-8000-000000000011', 'NB 12', 'Nigerian Breweries', 12, false);

insert into public.products(id, business_id, name, bottles_per_crate, full_crate_price, bottle_price, bottles_returnable, bottle_type, crate_type_id, empty_family) values
  ('bbe00000-0000-4000-8000-000000000042', 'bbe00000-0000-4000-8000-000000000011', 'Goldberg', 12, 9000, 1000, true, 'Goldberg 60cl', 'bbe00000-0000-4000-8000-000000000032', 'Nigerian Breweries'),
  ('bbe00000-0000-4000-8000-000000000043', 'bbe00000-0000-4000-8000-000000000011', 'Castle Lite', 12, 12000, 1000, true, 'Castle Lite bottle', 'bbe00000-0000-4000-8000-000000000031', 'International Breweries');

alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(customer_id, business_id, crate_type_id, crate_type, quantity) values
  ('bbe00000-0000-4000-8000-000000000021', 'bbe00000-0000-4000-8000-000000000011', 'bbe00000-0000-4000-8000-000000000032', 'NB 12', 1);
alter table public.crate_obligations enable trigger legacy_scope_business_write;

alter table public.stock disable trigger legacy_scope_business_write;
insert into public.stock(product_id, total_bottles, business_id) values
  ('bbe00000-0000-4000-8000-000000000043', 12, 'bbe00000-0000-4000-8000-000000000011');
alter table public.stock enable trigger legacy_scope_business_write;

-- 1. Verify strict client grants on both new public wrapper RPCs.
do $grants$
begin
  if has_function_privilege('anon', 'public.can_use_checkout_extra_empties(uuid)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.can_use_checkout_extra_empties(uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.can_use_checkout_extra_empties(uuid)', 'EXECUTE')
  then raise exception 'can_use_checkout_extra_empties grants mismatch'; end if;

  if has_function_privilege('anon', 'public.save_business_sale_with_extra_empties(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,bigint,integer,text)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.save_business_sale_with_extra_empties(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,bigint,integer,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.save_business_sale_with_extra_empties(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,bigint,integer,text)', 'EXECUTE')
  then raise exception 'save_business_sale_with_extra_empties grants mismatch'; end if;
end;
$grants$;

-- 2. Verify paused-by-default behaviour before enrolling this disposable depot.
set local role authenticated;
do $paused_default$
declare
  depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
  customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
  req constant uuid := 'bbe00000-0000-4000-8000-000000000061';
  today date := (now() at time zone 'Africa/Lagos')::date;
begin
  perform set_config('request.jwt.claim.sub', 'bbe00000-0000-4000-8000-000000000001', true);
  if public.can_use_checkout_extra_empties(depot) is distinct from false
  then raise exception 'Extra-empties wrapper must start disabled'; end if;
  begin
    perform public.save_business_sale_with_extra_empties(
      depot, customer, req, today, 2000, 'cash', '[]'::jsonb,
      '{"currentReturns":{"crates":[],"bottles":[]},"held":[],"credits":[]}'::jsonb
    );
    raise exception 'Disabled wrapper unexpectedly accepted a sale' using errcode = 'PT130';
  exception when insufficient_privilege then null;
  end;
end;
$paused_default$;
reset role;

-- Enable ONLY for this disposable rollback-only transaction & depot.
update private.full_checkout_pilot set enabled = true, business_id = 'bbe00000-0000-4000-8000-000000000011' where singleton;
update private.checkout_extra_empty_pilot set enabled = true, business_id = 'bbe00000-0000-4000-8000-000000000011' where singleton;

-- Separate synthetic transaction scope: no sale empties are expected, but an older NB crate returns.
savepoint nonreturnable_extra;
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family)
values ('bbe00000-0000-4000-8000-000000000044','bbe00000-0000-4000-8000-000000000011','Nonreturnable test drink',12,12000,1000,false,null,'bbe00000-0000-4000-8000-000000000031','International Breweries');
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.stock(product_id,total_bottles,business_id) values
 ('bbe00000-0000-4000-8000-000000000044',12,'bbe00000-0000-4000-8000-000000000011');
alter table public.stock enable trigger legacy_scope_business_write;
set local role authenticated;
do $nonreturnable$
declare
 depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
 customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
 product constant uuid := 'bbe00000-0000-4000-8000-000000000044';
 nb constant uuid := 'bbe00000-0000-4000-8000-000000000032';
 req constant uuid := 'bbe00000-0000-4000-8000-000000000078';
 today date := (now() at time zone 'Africa/Lagos')::date;
 lines jsonb; reviewed jsonb; expected_disp jsonb; saved jsonb; sale_id uuid; recovered jsonb; retry jsonb;
begin
 perform set_config('request.jwt.claim.sub','bbe00000-0000-4000-8000-000000000001',true);
 if coalesce((select quantity from public.crate_obligations where business_id=depot and customer_id=customer and crate_type_id=nb),0)<>1 then raise exception 'Prior NB debt must be one';end if;
 select jsonb_build_array(jsonb_build_object(
 'productId',p.id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',1),
 'cratesTaken',0,'returnedCrates',0,'returnedBottles',0,
 'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,'quarter',p.quarter_crate_price,
 'bottle',p.bottle_price,'size',p.bottles_per_crate,'crate',p.crate_type_id,'returnable',p.bottles_returnable,'bottleType',p.bottle_type,'stock',12)))
 into lines from public.products p where p.business_id=depot and p.id=product;
 reviewed:=jsonb_build_object('currentReturns',jsonb_build_object('crates','[]'::jsonb,'bottles','[]'::jsonb),
 'held','[]'::jsonb,'credits',jsonb_build_array(jsonb_build_object('kind','crate','type',nb,'quantity',1,'expectedOutstanding',1)));
 expected_disp:=jsonb_build_array(jsonb_build_object('kind','crate','type',nb,'disposition','older_debt','quantity',1,'previousOwed',1,'remainingBeforeSale',0));
 saved:=public.save_business_sale_with_extra_empties(depot,customer,req,today,1000,'cash',lines,reviewed);
 sale_id:=(saved->>'id')::uuid;
 if sale_id is null or saved->>'total' is distinct from '1000' or saved->'extraEmptyDisposition' is distinct from expected_disp then
 raise exception 'Nonreturnable extra receipt mismatched: %',saved;end if;
 recovered:=public.check_business_extra_empties_sale_request(depot,req);
 if recovered->>'status' is distinct from 'saved' or (recovered->>'saleId')::uuid is distinct from sale_id
 or recovered->'extraEmptyDisposition' is distinct from expected_disp then raise exception 'Exact recovery mismatch';end if;
 retry:=public.save_business_sale_with_extra_empties(depot,customer,req,today,1000,'cash',lines,reviewed);
 if (retry->>'id')::uuid is distinct from sale_id or retry->'extraEmptyDisposition' is distinct from expected_disp then raise exception 'Retry mismatch';end if;
 begin
 perform public.save_business_sale_with_extra_empties(depot,customer,req,today,500,'cash',lines,reviewed);
 raise exception 'Tampered retry accepted' using errcode='PT130';
 exception when invalid_parameter_value then null;end;
end;
$nonreturnable$;
reset role;
do $nonreturnable_state$
declare
 depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
 customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
 product constant uuid := 'bbe00000-0000-4000-8000-000000000044';
 nb constant uuid := 'bbe00000-0000-4000-8000-000000000032';
 req constant uuid := 'bbe00000-0000-4000-8000-000000000078';
 sid uuid;
begin
 select id into sid from public.sales where business_id=depot and request_id=req;
 if (select count(*) from public.sales where business_id=depot)<>1
 or not exists(select 1 from public.sales where id=sid and customer_id=customer and total_amount=1000 and paid_amount=1000
 and payment_method='cash' and receipt_status='valid') then raise exception 'Unexpected sale/paid/count';end if;
 if (select count(*) from public.sale_items where sale_id=sid)<>1 or not exists(select 1 from public.sale_items where sale_id=sid and product_id=product and total_bottles=1 and line_total=1000) then raise exception 'Exact sale item mismatch';end if;
 if exists(select 1 from public.money_owed where business_id=depot and customer_id=customer and amount<>0) then raise exception 'Unexpected money owed';end if;
 if (select total_bottles from public.stock where business_id=depot and product_id=product) is distinct from 11
 or (select count(*) from public.stock_movements where business_id=depot and sale_id=sid)<>1 then raise exception 'Unexpected drink movement';end if;
 if exists(select 1 from public.empty_bottle_stock where business_id=depot)
 or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=nb) is distinct from 1
 or (select count(*) from public.empty_crate_stock where business_id=depot)<>1 then raise exception 'Unexpected empty stock';end if;
 if exists(select 1 from public.bottle_obligations where business_id=depot and customer_id=customer and quantity<>0)
 or exists(select 1 from public.crate_obligations where business_id=depot and customer_id=customer and quantity<>0)
 or exists(select 1 from private.sale_deposit_liabilities where business_id=depot and sale_id=sid) then raise exception 'Unexpected new empty debt or deposit';end if;
 if (select count(*) from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=sid)<>1
 or not exists(select 1 from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=sid
 and kind='crate' and physical_type=nb::text and disposition='older_debt' and quantity=1 and previous_owed=1 and remaining_before_sale=0) then raise exception 'Supplemental receipt mismatch';end if;
end;
$nonreturnable_state$;
update private.checkout_extra_empty_pilot set enabled=false where singleton;
set local role authenticated;
do $nonreturnable_paused$
declare depot constant uuid:='bbe00000-0000-4000-8000-000000000011';req constant uuid:='bbe00000-0000-4000-8000-000000000078';readback jsonb; sid uuid; expected_disp jsonb;
begin
 perform set_config('request.jwt.claim.sub','bbe00000-0000-4000-8000-000000000001',true);
 if public.can_use_checkout_extra_empties(depot) is distinct from false then raise exception 'Paused capability unexpectedly enabled';end if;
 select id into sid from public.sales where business_id=depot and request_id=req;
 expected_disp:=jsonb_build_array(jsonb_build_object('kind','crate','type','bbe00000-0000-4000-8000-000000000032','disposition','older_debt','quantity',1,'previousOwed',1,'remainingBeforeSale',0));
 readback:=public.check_business_extra_empties_sale_request(depot,req);
 if readback->>'status' is distinct from 'saved' or (readback->>'saleId')::uuid is distinct from sid or readback->>'requestKind' is distinct from 'extra-empties-v1' or readback->'extraEmptyDisposition' is distinct from expected_disp then raise exception 'Paused receipt missing';end if;
 perform set_config('request.jwt.claim.sub','bbe00000-0000-4000-8000-000000000002',true);
 begin
 perform public.check_business_extra_empties_sale_request(depot,req);
 raise exception 'Foreign owner read status' using errcode='PT130';
 exception when insufficient_privilege then null;end;
 begin
 perform public.owner_read_checkout_extra_empties_receipt(depot,(readback->>'saleId')::uuid);
 raise exception 'Foreign owner read receipt' using errcode='PT130';
 exception when insufficient_privilege then null;end;
end;
$nonreturnable_paused$;
reset role;
do $nonreturnable_state$
declare
 depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
 customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
 product constant uuid := 'bbe00000-0000-4000-8000-000000000044';
 nb constant uuid := 'bbe00000-0000-4000-8000-000000000032';
 req constant uuid := 'bbe00000-0000-4000-8000-000000000078';
 sid uuid;
begin
 select id into sid from public.sales where business_id=depot and request_id=req;
 if (select count(*) from public.sales where business_id=depot)<>1
 or not exists(select 1 from public.sales where id=sid and customer_id=customer and total_amount=1000 and paid_amount=1000
 and payment_method='cash' and receipt_status='valid') then raise exception 'Unexpected sale/paid/count';end if;
 if (select count(*) from public.sale_items where sale_id=sid)<>1 or not exists(select 1 from public.sale_items where sale_id=sid and product_id=product and total_bottles=1 and line_total=1000) then raise exception 'Exact sale item mismatch';end if;
 if exists(select 1 from public.money_owed where business_id=depot and customer_id=customer and amount<>0) then raise exception 'Unexpected money owed';end if;
 if (select total_bottles from public.stock where business_id=depot and product_id=product) is distinct from 11
 or (select count(*) from public.stock_movements where business_id=depot and sale_id=sid)<>1 then raise exception 'Unexpected drink movement';end if;
 if exists(select 1 from public.empty_bottle_stock where business_id=depot)
 or (select quantity from public.empty_crate_stock where business_id=depot and crate_type_id=nb) is distinct from 1
 or (select count(*) from public.empty_crate_stock where business_id=depot)<>1 then raise exception 'Unexpected empty stock';end if;
 if exists(select 1 from public.bottle_obligations where business_id=depot and customer_id=customer and quantity<>0)
 or exists(select 1 from public.crate_obligations where business_id=depot and customer_id=customer and quantity<>0)
 or exists(select 1 from private.sale_deposit_liabilities where business_id=depot and sale_id=sid) then raise exception 'Unexpected new empty debt or deposit';end if;
 if (select count(*) from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=sid)<>1
 or not exists(select 1 from private.checkout_extra_empty_receipt_lines where business_id=depot and sale_id=sid
 and kind='crate' and physical_type=nb::text and disposition='older_debt' and quantity=1 and previous_owed=1 and remaining_before_sale=0) then raise exception 'Supplemental receipt mismatch';end if;
end;
$nonreturnable_state$;
rollback to savepoint nonreturnable_extra;
release savepoint nonreturnable_extra;

-- 3. Complete checkout + lost save response + recovery + retries as authenticated owner.
set local role authenticated;
do $e2e$
declare
  depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
  other_owner constant uuid := 'bbe00000-0000-4000-8000-000000000002';
  owner constant uuid := 'bbe00000-0000-4000-8000-000000000001';
  customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
  nb_crate constant uuid := 'bbe00000-0000-4000-8000-000000000032';
  castle constant uuid := 'bbe00000-0000-4000-8000-000000000043';
  req constant uuid := 'bbe00000-0000-4000-8000-000000000077';
  today date := (now() at time zone 'Africa/Lagos')::date;
  v_preview jsonb;
  v_lines jsonb;
  v_reviewed jsonb;
  v_tenders jsonb := '[{"method":"cash","amount":700},{"method":"transfer","amount":1300}]'::jsonb;
  v_saved jsonb;
  v_sale_id uuid;
  v_recovered jsonb;
  v_retry jsonb;
  v_expected_disp jsonb;
begin
  -- Foreign owner denied even while depot pilot is enabled.
  perform set_config('request.jwt.claim.sub', other_owner::text, true);
  if public.can_use_checkout_extra_empties(depot) is distinct from false
  then raise exception 'Foreign owner saw enrolled extra-empties gate'; end if;

  -- Enrolled active owner sees gate enabled.
  perform set_config('request.jwt.claim.sub', owner::text, true);
  if public.can_use_checkout_extra_empties(depot) is distinct from true
  then raise exception 'Enrolled active owner could not see extra-empties gate'; end if;

  -- Pre-sale older empty balance quote matches NB crate = 1 owed, 0 reserved, no Goldberg debt.
  v_preview := public.preview_checkout_older_empty_balances(depot, customer, array[nb_crate], array['Goldberg 60cl']);
  if v_preview is distinct from jsonb_build_object(
    'depotId', depot,
    'customerId', customer,
    'balances', jsonb_build_array(
      jsonb_build_object(
        'depotId', depot, 'customerId', customer,
        'kind', 'crate', 'type', nb_crate,
        'outstanding', 1, 'reserved', 0
      )
    )
  ) then raise exception 'Unexpected pre-sale older balance quote: %', v_preview; end if;

  -- Exact rpcLines payload shape matching src/app/businesses/[businessId]/sales/extra-empties-actions.ts.
  select jsonb_build_array(jsonb_build_object(
    'productId', p.id,
    'quantity', jsonb_build_object('crates', 0, 'fraction', 0, 'bottles', 2),
    'cratesTaken', 0,
    'returnedCrates', 0,
    'returnedBottles', 0,
    'expected', jsonb_build_object(
      'full', p.full_crate_price,
      'half', p.half_crate_price,
      'quarter', p.quarter_crate_price,
      'bottle', p.bottle_price,
      'size', p.bottles_per_crate,
      'crate', p.crate_type_id,
      'returnable', p.bottles_returnable,
      'bottleType', p.bottle_type,
      'stock', 12
    )
  )) into v_lines
  from public.products p
  where p.business_id = depot and p.id = castle;

  -- Canonical #404 reviewed payload: 2 unmatched Goldberg held + 1 NB crate applied to older debt.
  v_reviewed := jsonb_build_object(
    'currentReturns', jsonb_build_object('crates', '[]'::jsonb, 'bottles', '[]'::jsonb),
    'held', jsonb_build_array(
      jsonb_build_object('kind', 'bottle', 'type', 'Goldberg 60cl', 'quantity', 2, 'disposition', 'hold')
    ),
    'credits', jsonb_build_array(
      jsonb_build_object('kind', 'crate', 'type', nb_crate, 'quantity', 1, 'expectedOutstanding', 1)
    )
  );

  v_expected_disp := jsonb_build_array(
    jsonb_build_object('kind', 'bottle', 'type', 'Goldberg 60cl', 'disposition', 'hold', 'quantity', 2),
    jsonb_build_object('kind', 'crate', 'type', nb_crate, 'disposition', 'older_debt', 'quantity', 1, 'previousOwed', 1, 'remainingBeforeSale', 0)
  );

  -- Execute atomic sale via the public authenticated RPC.
  v_saved := public.save_business_sale_with_extra_empties(
    depot, customer, req, today, 2000, 'mixed', v_lines, v_reviewed, v_tenders
  );
  v_sale_id := (v_saved->>'id')::uuid;
  if v_sale_id is null or v_saved->>'total' <> '2000'
     or v_saved->'extraEmptyDisposition' is distinct from v_expected_disp
  then raise exception 'Unexpected save receipt: %', v_saved; end if;

  -- Simulate LOST SAVE RESPONSE: discard v_saved and recover strictly via status RPC.
  v_recovered := public.check_business_extra_empties_sale_request(depot, req);
  if v_recovered->>'status' is distinct from 'saved'
     or (v_recovered->>'saleId')::uuid is distinct from v_sale_id
     or v_recovered->>'requestKind' is distinct from 'extra-empties-v1'
     or v_recovered->'extraEmptyDisposition' is distinct from v_expected_disp
  then raise exception 'Lost-response recovery failed or mismatched: %', v_recovered; end if;

  -- Exact retry after lost response returns the same saleId with zero duplicate writes.
  v_retry := public.save_business_sale_with_extra_empties(
    depot, customer, req, today, 2000, 'mixed', v_lines, v_reviewed, v_tenders
  );
  if (v_retry->>'id')::uuid is distinct from v_sale_id
     or v_retry->'extraEmptyDisposition' is distinct from v_expected_disp
  then raise exception 'Idempotent retry returned wrong receipt: %', v_retry; end if;

  -- Tampered retry (different amount) must be rejected.
  begin
    perform public.save_business_sale_with_extra_empties(
      depot, customer, req, today, 1500, 'mixed', v_lines, v_reviewed,
      '[{"method":"cash","amount":500},{"method":"transfer","amount":1000}]'::jsonb
    );
    raise exception 'Tampered retry unexpectedly succeeded' using errcode = 'PT130';
  exception when invalid_parameter_value then null;
  end;

  -- Tampered retry (different reviewed extra-empty disposition) must be rejected.
  begin
    perform public.save_business_sale_with_extra_empties(
      depot, customer, req, today, 2000, 'mixed', v_lines,
      jsonb_set(v_reviewed, '{held,0,quantity}', '1'), v_tenders
    );
    raise exception 'Tampered extra-empty retry unexpectedly succeeded' using errcode = 'PT130';
  exception when invalid_parameter_value then null;
  end;
end;
$e2e$;
reset role;

-- 4. Verify database state directly: sale, stock, customer balances, and receipt ALL agree.
do $verify_state$
declare
  depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
  customer constant uuid := 'bbe00000-0000-4000-8000-000000000021';
  nb_crate constant uuid := 'bbe00000-0000-4000-8000-000000000032';
  castle constant uuid := 'bbe00000-0000-4000-8000-000000000043';
  req constant uuid := 'bbe00000-0000-4000-8000-000000000077';
  v_sale_id uuid;
begin
  select id into v_sale_id from public.sales where business_id = depot and request_id = req;
  -- Exactly one valid sale for ₦2,000 paid in full.
  if (select count(*) from public.sales where business_id = depot and request_id = req) <> 1
     or not exists (
       select 1 from public.sales
       where id = v_sale_id and customer_id = customer
         and total_amount = 2000 and paid_amount = 2000
         and payment_method = 'mixed' and receipt_status = 'valid'
     )
  then raise exception 'Sale record does not match expected receipt'; end if;

  -- Drink stock: Castle Lite 12 -> 10 (only 2 bottles deducted despite retry).
  if (select total_bottles from public.stock where business_id = depot and product_id = castle) <> 10
     or (select count(*) from public.stock_movements where business_id = depot and sale_id = v_sale_id) <> 1
  then raise exception 'Drink stock or stock movement mismatch'; end if;

  -- Accepted older-debt NB crate enters depot empty stock once (despite retry).
  -- Held Goldberg bottles stay separate and do NOT enter available empty stock.
  if exists (select 1 from public.empty_bottle_stock where business_id = depot)
     or (select quantity from public.empty_crate_stock where business_id = depot and crate_type_id = nb_crate) is distinct from 1
     or (select count(*) from public.empty_crate_stock where business_id = depot) <> 1
  then raise exception 'Accepted older-debt crate or held bottle stock mismatch'; end if;

  -- Customer balances: owes 2 Castle Lite bottles (0 Goldberg) and 0 NB crates (1 -> 0).
  if (select quantity from public.bottle_obligations where business_id = depot and customer_id = customer and bottle_type = 'Castle Lite bottle') <> 2
     or exists (select 1 from public.bottle_obligations where business_id = depot and customer_id = customer and bottle_type = 'Goldberg 60cl')
     or (select quantity from public.crate_obligations where business_id = depot and customer_id = customer and crate_type_id = nb_crate) <> 0
  then raise exception 'Customer empty obligations mismatch after checkout'; end if;

  -- Immutable supplemental receipt lines match both dispositions once.
  if (select count(*) from private.checkout_extra_empty_receipt_lines where business_id = depot and sale_id = v_sale_id) <> 2
     or not exists (
       select 1 from private.checkout_extra_empty_receipt_lines
       where business_id = depot and sale_id = v_sale_id
         and kind = 'bottle' and physical_type = 'Goldberg 60cl'
         and disposition = 'hold' and quantity = 2
         and previous_owed is null and remaining_before_sale is null
     )
     or not exists (
       select 1 from private.checkout_extra_empty_receipt_lines
       where business_id = depot and sale_id = v_sale_id
         and kind = 'crate' and physical_type = nb_crate::text
         and disposition = 'older_debt' and quantity = 1
         and previous_owed = 1 and remaining_before_sale = 0
     )
  then raise exception 'Supplemental receipt lines mismatch'; end if;
end;
$verify_state$;

-- 5. Recovery must STILL work after the gate is paused again (read-only).
update private.checkout_extra_empty_pilot set enabled = false where singleton;
set local role authenticated;
do $paused_recovery$
declare
  depot constant uuid := 'bbe00000-0000-4000-8000-000000000011';
  req constant uuid := 'bbe00000-0000-4000-8000-000000000077';
  v_read jsonb;
begin
  perform set_config('request.jwt.claim.sub', 'bbe00000-0000-4000-8000-000000000001', true);
  if public.can_use_checkout_extra_empties(depot) is distinct from false
  then raise exception 'Paused gate still advertised extra empties'; end if;
  v_read := public.check_business_extra_empties_sale_request(depot, req);
  if v_read->>'status' is distinct from 'saved'
     or jsonb_array_length(v_read->'extraEmptyDisposition') <> 2
  then raise exception 'Paused recovery failed to return original receipt: %', v_read; end if;

  if has_function_privilege('anon', 'public.owner_read_checkout_extra_empties_receipt(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.owner_read_checkout_extra_empties_receipt(uuid,uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.owner_read_checkout_extra_empties_receipt(uuid,uuid)', 'EXECUTE')
  then raise exception 'owner_read_checkout_extra_empties_receipt grants mismatch'; end if;

  v_read := public.owner_read_checkout_extra_empties_receipt(depot, (select id from public.sales where business_id = depot and request_id = req));
  if v_read is null or jsonb_array_length(v_read->'extraEmptyDisposition') <> 2
  then raise exception 'Paused receipt read failed: %', v_read; end if;

  -- Unknown/ordinary sale returns NULL cleanly without raising 23514.
  if public.owner_read_checkout_extra_empties_receipt(depot, 'bbe00000-0000-4000-8000-000000000099') is not null
  then raise exception 'Expected NULL for sale without extra empties'; end if;

  perform set_config('request.jwt.claim.sub', 'bbe00000-0000-4000-8000-000000000002', true);
  begin
    perform public.owner_read_checkout_extra_empties_receipt(depot, (select id from public.sales where business_id = depot and request_id = req));
    raise exception 'Foreign owner read extra-empties receipt' using errcode = 'PT130';
  exception when insufficient_privilege then null;
  end;
end;
$paused_recovery$;
reset role;

rollback;
