begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 ret constant uuid:='a7300000-0000-4000-9000-000000000691';
 payout constant uuid:='a7300000-0000-4000-9000-000000000692';
 lost constant uuid:='a7300000-0000-4000-9000-000000000693';
 closed_return constant uuid:='a7300000-0000-4000-9000-000000000694';
 closed_refund constant uuid:='a7300000-0000-4000-9000-000000000695';
 c uuid; s uuid; t uuid; r jsonb; p jsonb; q integer;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 select quantity into strict q from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 if has_function_privilege('authenticated','public.owner_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer)','execute')
   or has_function_privilege('authenticated','public.owner_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)','execute')
   or has_function_privilege('anon','public.owner_record_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer)','execute')
   or has_function_privilege('service_role','public.owner_record_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text,text)','execute')
 then raise exception 'Packing writer alternate grant remains'; end if;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',owner,true);
 if public.owner_read_registered_packing_service(d,c,s) is distinct from '{"returns":false,"refunds":false}'::jsonb
    or has_function_privilege('anon','public.owner_read_registered_packing_service(uuid,uuid,uuid)','execute')
    or has_function_privilege('service_role','public.owner_read_registered_packing_service(uuid,uuid,uuid)','execute')
 then raise exception 'Unconfigured capability or grants wrong'; end if;
 begin
   perform public.owner_record_registered_packing_return(d,ret,s,c,t,1,1);
   raise exception 'Unconfigured service was writable' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if public.owner_check_registered_packing_return(d,ret,s,c,t,1,1) is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Missing return was falsely confirmed'; end if;
 begin
   perform public.owner_close_registered_packing_attempt(d,c,s,closed_return,'return',t,1);
   raise exception 'Unregistered sale received a closed attempt' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 reset role;
 insert into private.packing_service_write_gate values(d,true,false);
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_read_registered_packing_service(d,c,s);
   raise exception 'Another owner could read service capability' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_record_registered_packing_return(d,ret,s,c,t,1,1);
   raise exception 'Configured service let another owner write' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 if public.owner_read_registered_packing_service(d,c,s) is distinct from '{"returns":true,"refunds":false}'::jsonb
 then raise exception 'Return-only capability was not exact'; end if;
 begin
   perform public.owner_read_registered_packing_service(d,ret,s);
   raise exception 'Wrong customer could read service capability' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if public.owner_close_registered_packing_attempt(d,c,s,closed_return,'return',t,1) is distinct from
    jsonb_build_object('status','closed','requestId',closed_return) then
   raise exception 'Pending return not safely closed'; end if;
 begin
   perform public.owner_record_registered_packing_return(d,closed_return,s,c,t,1,1);
   raise exception 'Late closed return recorded' using errcode='PT001';
 exception when object_not_in_prerequisite_state then null; end;
 r:=public.owner_record_registered_packing_return(d,ret,s,c,t,1,1);
 if r->>'refundDue'<>'1000' or public.owner_record_registered_packing_return(d,ret,s,c,t,1,1) is distinct from r
 then raise exception 'Allowed return or exact replay failed'; end if;
 begin
   perform public.owner_record_registered_packing_refund(d,s,c,ret,payout,1000,'transfer','STAGE-REFERENCE-A730');
   raise exception 'Return rollout also enabled refunds' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 reset role;
 update private.packing_service_write_gate set return_enabled=false,refund_enabled=true where business_id=d;
 set local role authenticated;
 if not public.owner_preview_packing_refunds(d,c,s) @> '[{"amount":1000,"paid":false}]' then
   raise exception 'Pending refund not readable during return pause'; end if;
 if public.owner_read_registered_packing_service(d,c,s) is distinct from '{"returns":false,"refunds":true}'::jsonb
 then raise exception 'Refund-only capability was not exact'; end if;
 if public.owner_close_registered_packing_attempt(d,c,s,closed_refund,'refund',ret,1000,'transfer') is distinct from
    jsonb_build_object('status','closed','requestId',closed_refund) then
   raise exception 'Pending refund not safely closed'; end if;
 begin
   perform public.owner_record_registered_packing_refund(d,s,c,ret,closed_refund,1000,'transfer','STAGE-REFERENCE-A730');
   raise exception 'Late closed refund recorded' using errcode='PT001';
 exception when object_not_in_prerequisite_state then null; end;
 p:=public.owner_record_registered_packing_refund(d,s,c,ret,payout,1000,'transfer','STAGE-REFERENCE-A730');
 if p->>'state'<>'owner_recorded' or public.owner_record_registered_packing_refund(d,s,c,ret,payout,1000,'transfer','STAGE-REFERENCE-A730') is distinct from p
 then raise exception 'Allowed refund or replay failed'; end if;
 reset role;
 update private.packing_service_write_gate set refund_enabled=false where business_id=d;
 set local role authenticated;
 if public.owner_read_registered_packing_service(d,c,s) is distinct from '{"returns":false,"refunds":false}'::jsonb
 then raise exception 'Paused service still advertised as writable'; end if;
 if not public.owner_preview_packing_refunds(d,c,s) @> '[{"amount":1000,"paid":true}]' then
   raise exception 'Pausing refund writes hid saved historical evidence'; end if;
 if public.owner_check_registered_packing_return(d,ret,s,c,t,1,1)->'receipt' is distinct from r
    or public.owner_check_registered_packing_refund(d,s,c,ret,payout,1000,'transfer')->'receipt' is distinct from p
    or public.owner_check_registered_packing_refund(d,s,c,ret,lost,1000,'cash') is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Read-only replay changed or guessed a manually saved receipt'; end if;
 begin
   perform public.owner_check_registered_packing_return(d,ret,s,c,t,1,2);
   raise exception 'Changed reviewed count was confirmed' using errcode='PT001';
 exception when serialization_failure then null; end;
 begin
   perform public.owner_check_registered_packing_refund(d,s,c,ret,payout,990,'transfer');
   raise exception 'Changed refund amount was confirmed' using errcode='PT001';
 exception when serialization_failure then null; end;
 if public.owner_close_registered_packing_attempt(d,c,s,ret,'return',t,1)->'receipt' is distinct from r
    or public.owner_close_registered_packing_attempt(d,c,s,payout,'refund',ret,1000,'transfer')->'receipt' is distinct from p
    or public.owner_check_registered_packing_return(d,closed_return,s,c,t,1,1) is distinct from
      jsonb_build_object('status','closed','requestId',closed_return)
    or public.owner_check_registered_packing_refund(d,s,c,ret,closed_refund,1000,'transfer') is distinct from
      jsonb_build_object('status','closed','requestId',closed_refund)
    or public.owner_close_registered_packing_attempt(d,c,s,closed_refund,'refund',ret,1000,'transfer') is distinct from
      jsonb_build_object('status','closed','requestId',closed_refund)
 then raise exception 'Committed receipt or closed marker changed after pause'; end if;
 begin
   perform public.owner_close_registered_packing_attempt(d,c,s,closed_refund,'refund',ret,900,'transfer');
   raise exception 'Changed closed amount was accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 if p ? 'transferReference' or p ? 'transfer_reference'
    or public.owner_check_registered_packing_refund(d,s,c,ret,payout,1000,'transfer')::text like '%STAGE-REFERENCE-A730%'
 then raise exception 'Status disclosed bank transfer reference'; end if;
 begin
   perform public.owner_check_registered_packing_refund(d,s,c,ret,payout,1000,'cash');
   raise exception 'Changed refund method was confirmed' using errcode='PT001';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_check_registered_packing_refund(d,s,c,ret,payout,1000,'transfer');
   raise exception 'Other depot owner read refund status' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_close_registered_packing_attempt(d,c,s,closed_return,'return',t,1);
   raise exception 'Other owner closed this attempt' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 reset role;
 if (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>q+1
   or (select count(*) from private.packing_refund_paid where business_id=d and return_request_id=ret)<>1
 then raise exception 'Service applied more than once'; end if;
end
$test$;
rollback;
