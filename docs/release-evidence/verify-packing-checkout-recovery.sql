-- Only after the isolated paid packing fixture actually committed, so this
-- is a fresh request like a user tapping Check Sale after a network failure.
begin;
do $recover_test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 request constant uuid:='a7300000-0000-4000-9000-000000000411';
 unknown constant uuid:='a7300000-0000-4000-9000-000000000421';
 returned constant uuid:='a7300000-0000-4000-9000-000000000422';
 original_receipt jsonb; sale uuid; typ uuid; ordinary uuid; qty integer;
begin
 perform set_config('request.jwt.claim.sub',owner,true);
 update private.full_checkout_pilot set enabled=false where singleton;
 select sale_id into strict sale from private.packing_deposit_receipts where business_id=d and request_id=request;
 select crate_type_id into strict typ from private.packing_crate_loans where business_id=d and sale_id=sale;
 select quantity into strict qty from private.packing_bare_crate_stock where business_id=d and crate_type_id=typ;
 if public.can_record_business_sale(d) then raise exception 'Test must recover with the pilot paused'; end if;
 original_receipt:=private.check_packing_checkout(d,request);
 if not original_receipt @> '{"status":"saved","total":2800,"paid":2800,"owing":0,"packingDeposit":{"amount":1000,"method":"transfer"},"packing":[{"quantity":1,"depositTotal":1000}]}'
   or original_receipt->>'saleId' is distinct from sale::text
 then raise exception 'Cannot recover the posted packing receipt: %',original_receipt; end if;

 if private.check_packing_checkout(d,unknown) is distinct from '{"status":"unknown"}'::jsonb
   or exists(select from private.business_sale_request_fences where business_id=d and request_id=unknown)
 then raise exception 'Read-only recovery created a fence or found a false receipt'; end if;
 perform public.check_business_sale_request(d,unknown,true);
 if private.check_packing_checkout(d,unknown) is distinct from '{"status":"closed"}'::jsonb
 then raise exception 'Not preserving original closed status'; end if;

 select request_id into strict ordinary from public.sales s
   where s.business_id=d and s.request_id is not null and s.request_id<>request
     and not exists(select from private.packing_crate_loans p where p.business_id=d and p.sale_id=s.id)
   order by s.request_id limit 1;
 if private.check_packing_checkout(d,ordinary) is distinct from public.check_business_deposit_sale_request(d,ordinary,false)
 then raise exception 'Ordinary sale recovery changed'; end if;

 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.check_packing_checkout(d,request);
  raise exception 'Different owner saw the packing receipt' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 perform private.return_packing_crate(d,returned,sale,customer,typ,1);
 if private.check_packing_checkout(d,request) is distinct from original_receipt
   or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=typ)<>qty+1
   or has_function_privilege('authenticated','private.check_packing_checkout(uuid,uuid)','execute')
   or has_function_privilege('anon','private.check_packing_checkout(uuid,uuid)','execute')
 then raise exception 'Return or recovery altered the original receipt or bypassed permissions'; end if;
end;
$recover_test$;
rollback;
