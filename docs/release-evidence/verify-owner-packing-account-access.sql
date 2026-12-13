-- Disposable real schema. No effect after rollback.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 unregistered constant uuid:='a7300000-0000-4000-9000-000000000002';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 client uuid; expected bigint;
begin
 if not exists(select 1 from private.packing_crate_loans where business_id=d) then
   raise exception 'Expected existing custody fixture';
 end if;
 select customer_id into strict client from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select coalesce(sum(issued-returned),0) into expected from private.packing_crate_loans where business_id=d and customer_id=client;
 if has_function_privilege('anon','public.can_read_owner_packing_account(uuid)','execute')
    or has_function_privilege('service_role','public.can_read_owner_packing_account(uuid)','execute')
    or has_function_privilege('anon','public.owner_read_registered_packing_account(uuid,uuid,timestamptz,uuid,uuid)','execute')
    or has_function_privilege('service_role','public.owner_read_registered_packing_account(uuid,uuid,timestamptz,uuid,uuid)','execute')
 then raise exception 'Packing read access is overly broad'; end if;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 if public.can_read_owner_packing_account(d) then raise exception 'Other owner sees packing read eligibility'; end if;
 begin
   perform public.owner_read_registered_packing_account(d,client);
   raise exception 'Other owner saw registered packing balances' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if public.can_read_owner_packing_account(unregistered) then raise exception 'Unregistered depot reads packing service'; end if;
 perform set_config('request.jwt.claim.sub',owner,true);
 if not public.can_read_owner_packing_account(d) then raise exception 'Paused owner cannot read existing custody'; end if;
 reset role;
 delete from private.packing_checkout_gate where business_id=d;
 set local role authenticated;
 if not public.can_read_owner_packing_account(d) then raise exception 'Missing gate hid previously issued custody'; end if;
 if (public.owner_read_registered_packing_account(d,client)->>'outstandingCrates')::bigint is distinct from expected
 then raise exception 'Registered summary lost existing custody after issuance paused'; end if;
 if public.can_read_owner_packing_account(null) then raise exception 'Unscoped warehouse custody is readable'; end if;
 reset role;
end
$test$;
rollback;
