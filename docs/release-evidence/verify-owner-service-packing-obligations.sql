-- Full disposable schema, with an exact paid packing receipt from the earlier fixture.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 ret constant uuid:='a7300000-0000-4000-9000-000000000601';
 payout constant uuid:='a7300000-0000-4000-9000-000000000602';
 absent constant uuid:='a7300000-0000-4000-9000-000000000603';
 c uuid; s uuid; t uuid; r jsonb; p jsonb; stock_before integer; debt_before bigint;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 select quantity into strict stock_before from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 select coalesce(sum(quantity),0) into debt_before from public.crate_obligations where business_id=d and customer_id=c;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 if has_function_privilege('anon','public.owner_preview_packing_return(uuid,uuid,uuid)','execute')
    or has_function_privilege('service_role','public.owner_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)','execute')
    or has_function_privilege('authenticated','private.assert_owner_packing_sale(uuid,uuid,uuid)','execute')
    or has_function_privilege('authenticated','private.record_owner_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer)','execute')
 then raise exception 'Private packing service access changed'; end if;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_preview_packing_return(d,c,s);
   raise exception 'Other owner can read packing loan' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_record_packing_return(d,ret,s,c,t,1,1);
   raise exception 'Other owner can return packing loan' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
   perform public.owner_preview_packing_refunds(d,c,absent);
   raise exception 'Unlinked refund preview was exposed' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if not public.owner_preview_packing_return(d,c,s) @> '[{"outstanding":1}]'::jsonb
 then raise exception 'Open loan is hidden while checkout is paused'; end if;
 r:=public.owner_record_packing_return(d,ret,s,c,t,1,1);
 if not r @> '{"refundDue":1000,"returned":1,"stillOwed":0}'::jsonb
    or public.owner_record_packing_return(d,ret,s,c,t,1,1) is distinct from r
    or public.owner_preview_packing_return(d,c,s) is distinct from '[]'::jsonb
 then raise exception 'Paused return or replay changed physical obligation'; end if;
 if not public.owner_preview_packing_refunds(d,c,s) @> '[{"amount":1000,"paid":false}]'::jsonb
 then raise exception 'Exact refund due did not remain visible'; end if;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_record_packing_refund(d,c,ret,payout,1000,'cash');
   raise exception 'Other owner can record packing refund' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 p:=public.owner_record_packing_refund(d,c,ret,payout,1000,'cash');
 if not p @> '{"amount":1000,"method":"cash","state":"owner_recorded"}'::jsonb
    or public.owner_record_packing_refund(d,c,ret,payout,1000,'cash') is distinct from p
    or not public.owner_preview_packing_refunds(d,c,s) @> '[{"amount":1000,"paid":true}]'::jsonb
 then raise exception 'Paused refund or replay changed its exact receipt'; end if;
 reset role;
 if (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>stock_before+1
    or (select coalesce(sum(quantity),0) from public.crate_obligations where business_id=d and customer_id=c)<>debt_before
    or (select count(*) from private.packing_refund_paid where business_id=d and return_request_id=ret)<>1
    or (select enabled from private.full_checkout_pilot where singleton)
 then raise exception 'Service path changed ordinary debt, repeated a write, or enabled checkout'; end if;
end
$test$;
rollback;
