-- Disposable fixtures only.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner_id constant text:='a7300000-0000-4000-8000-000000000002';
 outsider constant text:='a7300000-0000-4000-8000-000000000003';
 reg constant uuid:='a7300000-0000-4000-9000-000000000201';
 req constant uuid:='a7300000-0000-4000-9000-000000000202';
 today date:=(now() at time zone 'Africa/Lagos')::date;
 customer uuid;
 entry uuid;
 used_customer uuid;
 ledger_before jsonb;
 ledger_after jsonb;
begin
 update private.business_selection_gate set enabled=true where singleton;
 update private.business_customer_registration_gate set enabled=true where singleton;
 update private.business_customer_opening_gate set enabled=true where singleton;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 customer:=(public.register_business_customer(d,reg,'Synthetic Brought Forward',null,null,null)->>'customerId')::uuid;
 if customer is null or not public.can_view_pilot_brought_forward(d) then raise exception 'Expected opted-in test owner'; end if;
 select jsonb_build_array((select count(*) from public.sales where business_id=d),
 (select count(*) from public.customer_payments where business_id=d),
 (select count(*) from public.stock_movements where business_id=d),
 (select count(*) from public.crate_obligations where business_id=d),
 (select count(*) from public.bottle_obligations where business_id=d)) into ledger_before;
 perform set_config('request.jwt.claim.sub',outsider,true);
 begin
  perform public.record_pilot_brought_forward(d,customer,req,189400,today,'Disposable prior book');
  raise exception 'Other owner wrote to the depot';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 select customer_id into used_customer from public.sales where business_id=d and customer_id is not null limit 1;
 if used_customer is null then raise exception 'Expected customer with prior sales'; end if;
 begin
  perform public.record_pilot_brought_forward(d,used_customer,gen_random_uuid(),189400,today,'Prior activity');
  raise exception 'Accepted a customer with prior activity';
 exception when unique_violation then null; end;
 begin
  perform public.record_pilot_brought_forward(d,customer,req,189400,today+1,'Future date');
  raise exception 'Accepted a future balance date';
 exception when invalid_parameter_value then null; end;
 entry:=public.record_pilot_brought_forward(d,customer,req,189400,today,'Disposable prior book');
 if entry is null or (select amount from public.money_owed where business_id=d and customer_id=customer) is distinct from 189400
   or not exists(select 1 from public.customer_opening_balances where id=entry and amount=189400 and deposit_amount=0
    and crates='[]'::jsonb and bottles='[]'::jsonb and request_payload->>'kind'='pilot_money_brought_forward') then
  raise exception 'Opening and owed were not written together';
 end if;
 if public.record_pilot_brought_forward(d,customer,req,189400,today,'Disposable prior book') is distinct from entry then
  raise exception 'Retry did not recover first event';
 end if;
 begin
  perform public.record_pilot_brought_forward(d,customer,req,189100,today,'Disposable prior book');
  raise exception 'Changed request was accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_pilot_brought_forward(d,customer,gen_random_uuid(),189400,today,'Duplicate');
  raise exception 'Duplicate opening was accepted';
 exception when unique_violation then null; end;
 select jsonb_build_array((select count(*) from public.sales where business_id=d),
 (select count(*) from public.customer_payments where business_id=d),
 (select count(*) from public.stock_movements where business_id=d),
 (select count(*) from public.crate_obligations where business_id=d),
 (select count(*) from public.bottle_obligations where business_id=d)) into ledger_after;
 if ledger_before is distinct from ledger_after or exists(select 1 from private.pilot_brought_forward_context)
   or has_function_privilege('anon','public.record_pilot_brought_forward(uuid,uuid,uuid,integer,date,text)','EXECUTE') then
  raise exception 'Brought forward changed unrelated activity or privileges';
 end if;
end;
$test$;
rollback;
