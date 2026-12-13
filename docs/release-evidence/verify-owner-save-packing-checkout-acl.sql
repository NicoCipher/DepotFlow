begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 request constant uuid:='a7300000-0000-4000-9000-000000000624';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 paid constant text:='public.owner_save_paid_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)';
 no_deposit constant text:='public.owner_save_no_deposit_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb,integer,integer,text)';
begin
 if has_function_privilege('anon',paid,'execute') or has_function_privilege('service_role',paid,'execute')
  or has_function_privilege('anon',no_deposit,'execute') or has_function_privilege('service_role',no_deposit,'execute')
  or not has_function_privilege('authenticated',paid,'execute')
  or not has_function_privilege('authenticated',no_deposit,'execute')
 then raise exception 'Packing checkout privilege drift'; end if;

 -- Even if packing's own pilot toggle was left open, the ordinary exact
 -- checkout must still authorize the sale. Neither path may fall back.
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.exact_checkout_gate set enabled=false where singleton;
 insert into private.packing_checkout_gate(business_id,enabled) values(d,true)
   on conflict (business_id) do update set enabled=true;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
   perform public.owner_save_no_deposit_packing_checkout(d,request,customer,current_date,0,'cash','[]','[]','[]','[]');
   raise exception 'Paused no-deposit endpoint accepted a write' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_save_paid_packing_checkout(d,request,customer,current_date,0,'cash','[]','[]','[]','[]',1,1,'cash');
   raise exception 'Paused paid endpoint accepted a write' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 reset role;
 if exists(select from public.sales where business_id=d and request_id=request)
 then raise exception 'Paused request fell through to ordinary sales'; end if;
end
$test$;
rollback;
