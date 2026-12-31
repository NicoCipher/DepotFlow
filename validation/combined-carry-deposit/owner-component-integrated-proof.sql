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

-- Acceptance contract for the proposed combined RPC and component return
-- entrypoint. Run ONLY against disposable schema after BOTH are installed.
do $test$
declare
 d constant uuid:='cec00000-0000-4000-8000-000000000011';
 c constant uuid:='cec00000-0000-4000-8000-000000000022';
 drink constant uuid:='cec00000-0000-4000-8000-000000000041';
 drink_crate constant uuid:='cec00000-0000-4000-8000-000000000031';
 carrier constant uuid:='cec00000-0000-4000-8000-000000000032';
 idx integer; stock_before integer; req uuid; sale uuid; r1 uuid; r2 uuid;
 rev bigint; amount integer; agreement jsonb; lines jsonb; selection jsonb;
 reply jsonb; replay jsonb; liability private.sale_deposit_liabilities%rowtype;
 bottle_component jsonb; carrier_component jsonb; first_credit integer; second_credit integer;
 carrier_key text; parts jsonb; visit jsonb; credit_key uuid; payer_id uuid; amount_due integer; paid_result jsonb;
begin
 update private.business_crate_count_gate set enabled=true;
 update private.business_bottle_count_gate set enabled=true;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 rev:=(private.save_owner_depot_deposit_terms(d,rev,500,
    jsonb_build_array(
      jsonb_build_object('crateTypeId',drink_crate,'completeAmount',9000,'crateOnlyAmount',3000),
      jsonb_build_object('crateTypeId',carrier,'completeAmount',12500,'crateOnlyAmount',2500)
    ))->>'revision')::bigint;
 for idx in 0..3 loop
  stock_before:=48-idx*8;
  req:=('cec00000-0000-4000-8000-'||lpad((201+idx)::text,12,'0'))::uuid;
  r1:=('cec00000-0000-4000-8000-'||lpad((301+idx*2)::text,12,'0'))::uuid;
  r2:=('cec00000-0000-4000-8000-'||lpad((302+idx*2)::text,12,'0'))::uuid;
  amount:=case when idx<2 then 6500 else 7001 end;
  agreement:=case when idx<2 then '{"pricing":"fixed","refundPolicy":"per-piece"}'::jsonb
    else jsonb_build_object('pricing','custom','refundPolicy','per-piece','customAmount',amount) end;
  lines:=jsonb_build_array(jsonb_build_object('productId',drink,
    'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',8),
    'expected',jsonb_build_object('full',12000,'half',6000,'quarter',3000,'bottle',1000,
      'size',12,'crate',drink_crate,'returnable',true,'bottleType','Trophy 60cl','stock',stock_before),
    'cratesTaken',0,'returnedCrates',0,'returnedBottles',0));
  selection:=jsonb_build_array(jsonb_build_object('crateTypeId',carrier,'family','NB',
    'pocketCount',20,'quantity',1,'observedAvailable',5));
  reply:=public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(
    d,req,c,current_date,8000,'cash',lines,'[]','[]',selection,rev,amount,'cash',agreement);
  sale:=(reply->>'id')::uuid;
  select * into strict liability from private.sale_deposit_liabilities where business_id=d and sale_id=sale;
  replay:=public.verify_receipt((select verification_token from public.sales where id=sale and business_id=d));
  if (replay#>>'{refundable_deposit,amount}')::int<>amount
    or replay#>'{refundable_deposit,agreement}' is distinct from agreement
    or not coalesce((replay#>'{refundable_deposit,original_empties}') @>
      '[{"drink":"Carry crate · NB · 20 pockets","crates":1,"bottles":0}]'::jsonb,false)
    or jsonb_array_length(replay#>'{refundable_deposit,original_empties}')<>2
    or replay#>>'{refundable_deposit,original_empties}' like '%'||carrier::text||'%'
  then raise exception 'Public receipt did not preserve original carry deposit display'; end if;

  select x into strict bottle_component from jsonb_array_elements(liability.components) x
    where x->>'kind'='loose-bottle' and x->>'productId'=drink::text;
  select x into strict carrier_component from jsonb_array_elements(liability.components) x
    where x->>'origin'='carry-crate' and x->>'crateTypeId'=carrier::text;
  if liability.amount<>amount or liability.agreement is distinct from agreement
     or jsonb_array_length(liability.components)<>2
     or (bottle_component->>'quantity')::int<>8
     or (bottle_component->>'unitAmount')::int<>500
     or (carrier_component->>'quantity')::int<>1
     or (carrier_component->>'unitAmount')::int<>2500
     or carrier_component->>'kind'<>'bare-crate'
     or carrier_component->>'productId' is not null
     or nullif(bottle_component->>'componentKey','') is null
     or nullif(carrier_component->>'componentKey','') is null
     or bottle_component->>'componentKey'=carrier_component->>'componentKey'
     or (select total_bottles from public.stock where business_id=d and product_id=drink)<>stock_before-8
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=carrier)<>4
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=drink_crate)<>5
     or (select quantity from public.crate_obligations where business_id=d and customer_id=c and crate_type_id=carrier)<>1
     or coalesce((select quantity from public.crate_obligations where business_id=d and customer_id=c and crate_type_id=drink_crate),0)<>0
     or (select quantity from public.bottle_obligations where business_id=d and customer_id=c and bottle_type='Trophy 60cl')<>8
     or private.deposit_reserved_empty_units(d,c,'crate',carrier::text)<>1
     or private.deposit_reserved_empty_units(d,c,'bottle','Trophy 60cl')<>8
     or (idx>=2 and ((bottle_component->>'customAmount')::int<>4308 or (carrier_component->>'customAmount')::int<>2693))
     or reply->'extraEmptyCrates' is distinct from selection
  then raise exception 'Combined charge or physical identity mismatch'; end if;
  replay:=public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(
    d,req,c,current_date,8000,'cash',lines,'[]','[]',selection,rev,amount,'cash',agreement);
  if replay is distinct from reply or (select count(*) from public.sales where business_id=d)<>idx+1
    or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=carrier)<>4
  then raise exception 'Combined retry duplicated or changed receipt'; end if;
  begin
   perform public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(
    d,req,c,current_date,8000,'cash',lines,'[]','[]',
    jsonb_set(selection,'{0,quantity}','2'::jsonb),rev,amount,'cash',agreement);
   raise exception 'Changed carrier replay accepted';
  exception when serialization_failure or invalid_parameter_value then null; end;
  begin
   perform private.accept_exact_deposit_component_return(d,sale,r1,carrier_component->>'componentKey',1,drink_crate,1,null,0);
   raise exception 'Wrong physical carrier accepted';
  exception when invalid_parameter_value or serialization_failure then null; end;
  if exists(select from private.deposit_return_intakes where business_id=d and sale_id=sale)
   or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=carrier)<>4
  then raise exception 'Rejected return partially mutated liability'; end if;
  -- Current terms no longer describe the committed sale. Status-only recovery
  -- must use the immutable combined receipt, even with pilot paused.
  update public.customers set empties_deposit_required=false where business_id=d and id=c;
  update private.full_checkout_pilot set enabled=false where singleton;
  replay:=public.owner_check_checkout_ordinary_with_bare_crates_and_deposit(d,req);
  if replay->>'status' is distinct from 'saved' or replay->>'saleId' is distinct from sale::text
    or replay->'extraEmptyCrates' is distinct from selection or (replay#>>'{deposit,amount}')::int<>amount
    or replay#>'{deposit,agreement}' is distinct from agreement then
    raise exception 'Saved combined receipt failed recovery after change of customer terms'; end if;
  perform set_config('request.jwt.claim.sub','cec00000-0000-4000-8000-000000000002',true);
  if public.owner_check_checkout_ordinary_with_bare_crates_and_deposit(d,req)->>'status' is distinct from 'unknown'
   then raise exception 'Combined receipt leaked to a different owner'; end if;
  perform set_config('request.jwt.claim.sub','cec00000-0000-4000-8000-000000000001',true);
  update private.full_checkout_pilot set enabled=true where singleton;
  update public.customers set empties_deposit_required=true where business_id=d and id=c;
  carrier_key:=carrier_component->>'componentKey';
  parts:='[{"kind":"bare-crate","crates":1,"bottles":0,"expectedCrates":1,"expectedBottles":0}]';
  if not (private.combined_owner_customer_deposit_returns(d,c,0,true)->'items') @>
   jsonb_build_array(jsonb_build_object('saleId',sale,'productId',null,'componentKey',carrier_key,
      'crateTypeId',carrier,'origin','carry-crate','kind','bare-crate','cratesStillOwed',1,'bottlesStillOwed',0))
  then raise exception 'Carrier is missing from owner return view'; end if;
  -- Distinct request IDs, both return orders, and one exact replay.
  if idx%2=0 then
   first_credit:=private.accept_exact_deposit_component_return(d,sale,r1,bottle_component->>'componentKey',8,null,0,'Trophy 60cl',8);
   if private.accept_exact_deposit_component_return(d,sale,r1,bottle_component->>'componentKey',8,null,0,'Trophy 60cl',8)<>first_credit
    then raise exception 'Bottle return replay differs'; end if;
   visit:=private.record_customer_carrier_deposit_return(d,c,sale,carrier_key,r2,parts);
   second_credit:=(visit->>'refundDue')::int;
   if private.record_customer_carrier_deposit_return(d,c,sale,carrier_key,r2,parts) is distinct from visit
    then raise exception 'Carrier visit retry differs'; end if;
  else
   visit:=private.record_customer_carrier_deposit_return(d,c,sale,carrier_key,r1,parts);
   first_credit:=(visit->>'refundDue')::int;
   if private.record_customer_carrier_deposit_return(d,c,sale,carrier_key,r1,parts) is distinct from visit
    then raise exception 'Carrier visit replay differs'; end if;
   second_credit:=private.accept_exact_deposit_component_return(d,sale,r2,bottle_component->>'componentKey',8,null,0,'Trophy 60cl',8);
  end if;
  -- The owner records money already paid using the existing exact credit ID;
  -- this must not move stock again or settle the drink credit.
  select cr.request_id,cr.amount into strict credit_key,amount_due
   from private.deposit_return_credits cr where cr.business_id=d and cr.sale_id=sale and cr.component_key=carrier_key;
  if amount_due<>(case when idx<2 then 2500 else 2693 end)
   or not private.combined_owner_customer_refunds_due(d,c) @>
       jsonb_build_array(jsonb_build_object('refundKey',credit_key,'drink','Carry crate · NB · 20 pockets','amount',amount_due))
   then raise exception 'Exact carrier credit missing in refund due view'; end if;
  payer_id:=gen_random_uuid();
  begin
   perform public.record_customer_refund_paid(d,gen_random_uuid(),credit_key,payer_id,amount_due,'cash',null);
   raise exception 'Wrong customer received carrier refund';
  exception when insufficient_privilege then null; end;
  paid_result:=public.record_customer_refund_paid(d,c,credit_key,payer_id,amount_due,'cash',null);
  if paid_result->>'state' is distinct from 'recorded'
   or public.record_customer_refund_paid(d,c,credit_key,payer_id,amount_due,'cash',null) is distinct from paid_result
   or public.record_customer_refund_paid(d,c,credit_key,gen_random_uuid(),amount_due,'cash',null)->>'state' is distinct from 'already_recorded'
   or private.combined_owner_customer_refunds_due(d,c) @> jsonb_build_array(jsonb_build_object('refundKey',credit_key))
   or (select count(*) from private.deposit_refund_payout_receipts where business_id=d and credit_request_id=credit_key)<>1
   or not (private.combined_owner_customer_deposit_returns(d,c,0,false)->'items') @>
    jsonb_build_array(jsonb_build_object('saleId',sale,'componentKey',carrier_key,'creditEarned',amount_due,'payoutRecorded',amount_due))
  then raise exception 'Combined exact refund payout or owner readback mismatch'; end if;
  if first_credit+second_credit<>amount
     or private.deposit_reserved_empty_units(d,c,'crate',carrier::text)<>0
     or private.deposit_reserved_empty_units(d,c,'bottle','Trophy 60cl')<>0
     or coalesce((select quantity from public.crate_obligations where business_id=d and customer_id=c and crate_type_id=carrier),0)<>0
     or coalesce((select quantity from public.bottle_obligations where business_id=d and customer_id=c and bottle_type='Trophy 60cl'),0)<>0
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=carrier)<>5
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=drink_crate)<>5
     or (select count(*) from private.deposit_return_intakes where business_id=d and sale_id=sale)<>2
     or (select coalesce(sum(cr.amount),0) from private.deposit_return_credits cr where cr.business_id=d and cr.sale_id=sale)<>amount
  then raise exception 'Combined return/refund credit or idempotency mismatch'; end if;
 end loop;
end $test$;
