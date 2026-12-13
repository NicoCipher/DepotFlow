begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
do $fixture$
begin
 begin
  perform public.disposable_save_no_deposit_packing('a7300000-0000-4000-9000-000000000001',
   'a7300000-0000-4000-9000-000000000599','a7300000-0000-4000-9000-000000000051',
   current_date,110,'cash','[]','[]','[]','[]');
  raise exception 'Unarmed actor invoked the writer' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
  perform public.disposable_save_paid_packing('a7300000-0000-4000-9000-000000000001',
   'a7300000-0000-4000-9000-000000000599','a7300000-0000-4000-9000-000000000051',
   current_date,110,'mixed','[]','[]','[]','[]',1,1000,'transfer',
   '[{"method":"cash","amount":60},{"method":"transfer","amount":50}]'::jsonb);
  raise exception 'Unarmed actor invoked the paid writer' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.disposable_save_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb)','execute')
  or has_function_privilege('anon','public.disposable_save_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)','execute')
  or has_function_privilege('service_role','public.disposable_save_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)','execute')
  or has_function_privilege('service_role','public.disposable_save_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb)','execute')
  or has_function_privilege('authenticated','private.save_scoped_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb,integer,integer,text)','execute')
 then raise exception 'Disposable save exposed the real candidate or an unrelated role'; end if;
end
$fixture$;
rollback;
