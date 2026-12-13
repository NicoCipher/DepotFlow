-- Run before the final rollback of tenant_empty_crate_count_atomic.sql.
-- This block relies on its exact two-depot fixture, including B revocation.
do $acl$
begin
  if has_function_privilege('anon','public.check_business_empty_crate_count(uuid,uuid)','EXECUTE')
   or has_function_privilege('service_role','public.check_business_empty_crate_count(uuid,uuid)','EXECUTE')
   or not has_function_privilege('authenticated','public.check_business_empty_crate_count(uuid,uuid)','EXECUTE')
   or (select provolatile from pg_proc where oid='public.check_business_empty_crate_count(uuid,uuid)'::regprocedure)<>'s'
  then raise exception 'Count lookup escaped its read-only owner grant'; end if;
end;
$acl$;
update private.business_crate_count_gate set enabled=false where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','89b00000-0000-4000-8000-000000000002',true);
do $owner$
declare
  v_business constant uuid := '89b00000-0000-4000-9000-000000000021';
  v_request constant uuid := '89b00000-0000-4000-9000-000000000101';
  v_crate constant uuid := '89b00000-0000-4000-9000-000000000031';
  v_record jsonb;
begin
  v_record:=public.check_business_empty_crate_count(v_business,v_request);
  if v_record is distinct from jsonb_build_object('status','recorded',
    'requestId',v_request,'businessId',v_business,'crateTypeId',v_crate,
    'previous',0,'quantity',3,'businessDate','2026-10-17'::date)
  then raise exception 'Original count was not recovered after later stock change and write pause: %',v_record; end if;
  if public.check_business_empty_crate_count(v_business,'89b00000-0000-4000-9000-000000000201')
    is distinct from '{"status":"unresolved"}'::jsonb
  then raise exception 'Mismatched request did not stay unresolved'; end if;
  begin
    perform public.check_business_empty_crate_count('89b00000-0000-4000-9000-000000000022','89b00000-0000-4000-9000-000000000201');
    raise exception 'Foreign original count was visible' using errcode='PT001';
  exception when insufficient_privilege then null;
  end;
end;
$owner$;
select set_config('request.jwt.claim.sub','89b00000-0000-4000-8000-000000000003',true);
do $revoked_count$
begin
  begin
    perform public.check_business_empty_crate_count('89b00000-0000-4000-9000-000000000022','89b00000-0000-4000-9000-000000000201');
    raise exception 'Revoked owner recovered a count' using errcode='PT001';
  exception when insufficient_privilege then null;
  end;
end;
$revoked_count$;
reset role;
do $unchanged$
begin
  if (select quantity from public.empty_crate_stock where crate_type_id='89b00000-0000-4000-9000-000000000031')<>4
    or (select count(*) from private.business_empty_crate_counts)<>4
  then raise exception 'Recovery wrote a count or overwrote newer stock'; end if;
end;
$unchanged$;
