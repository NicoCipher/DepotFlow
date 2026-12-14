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
-- The client must not interpret "unresolved" as permission to clear its
-- marker. A request already on the wire can still acquire the writer lock.
-- A stale rejection shares 22023 with payload mismatch, so don't classify
-- from SQLSTATE or from missing history in isolation.
set local role authenticated;
select set_config('request.jwt.claim.sub','89b00000-0000-4000-8000-000000000002',true);
do $pending_not_cancelled$
declare
  v_business constant uuid := '89b00000-0000-4000-9000-000000000021';
  v_crate constant uuid := '89b00000-0000-4000-9000-000000000031';
  v_delayed constant uuid := '89b00000-0000-4000-9000-000000000106';
  v_stale constant uuid := '89b00000-0000-4000-9000-000000000105';
begin
  if public.check_business_empty_crate_count(v_business,v_delayed)
       is distinct from '{"status":"unresolved"}'::jsonb
     or public.check_business_empty_crate_count(v_business,v_stale)
       is distinct from '{"status":"unresolved"}'::jsonb
  then raise exception 'Missing requests did not present the same unknown state'; end if;

  -- Simulate the late arrival after the first lookup. Roll back this nested
  -- block so the original fixture's final audit/stock checks still apply.
  begin
    perform public.count_business_empty_crates(v_business,v_delayed,v_crate,5,4,'2026-10-18');
    if public.check_business_empty_crate_count(v_business,v_delayed)
       is distinct from jsonb_build_object('status','recorded','requestId',v_delayed,
         'businessId',v_business,'crateTypeId',v_crate,'previous',4,'quantity',5,
         'businessDate','2026-10-18'::date)
    then raise exception 'Originally unresolved request did not produce its exact receipt'; end if;
    raise sqlstate 'PT113' using message='Rollback synthetic late count';
  exception when sqlstate 'PT113' then null;
  end;
end;
$pending_not_cancelled$;
reset role;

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

update private.business_crate_count_gate set enabled=true where singleton;
-- Exercise the close-first and writer-first orders in the same owner fixture.
update private.businesses set status='active' where id='89b00000-0000-4000-9000-000000000021';
do $close_grants$
begin
  if has_function_privilege('anon','public.close_business_empty_crate_count(uuid,uuid)','EXECUTE')
  or has_function_privilege('service_role','public.close_business_empty_crate_count(uuid,uuid)','EXECUTE')
  or not has_function_privilege('authenticated','public.close_business_empty_crate_count(uuid,uuid)','EXECUTE')
  or has_table_privilege('authenticated','private.business_empty_crate_count_fences','INSERT')
  then raise exception 'Count close grants are incorrect'; end if;
end;
$close_grants$;
set local role authenticated;
select set_config('request.jwt.claim.sub','89b00000-0000-4000-8000-000000000002',true);
do $close_paths$
declare
  v_business constant uuid := '89b00000-0000-4000-9000-000000000021';
  v_crate constant uuid := '89b00000-0000-4000-9000-000000000031';
  v_closed constant uuid := '89b00000-0000-4000-9000-000000000107';
  v_saved constant uuid := '89b00000-0000-4000-9000-000000000101';
  v_terminal jsonb;
begin
  begin
    perform public.close_business_empty_crate_count('89b00000-0000-4000-9000-000000000022',v_closed);
    raise exception 'Foreign depot count request was closed' using errcode='PT113';
  exception when insufficient_privilege then null;
  end;
  if public.close_business_empty_crate_count(v_business,v_saved) is distinct from
     public.check_business_empty_crate_count(v_business,v_saved)
  then raise exception 'Close failed to return an already committed receipt'; end if;

  v_terminal:=public.close_business_empty_crate_count(v_business,v_closed);
  if v_terminal is distinct from pg_catalog.jsonb_build_object('status','closed','businessId',v_business,'requestId',v_closed)
     or public.close_business_empty_crate_count(v_business,v_closed) is distinct from v_terminal
  then raise exception 'Close did not return one durable, repeatable result'; end if;
  begin
    perform public.count_business_empty_crates(v_business,v_closed,v_crate,99,4,'2026-10-18');
    raise exception 'A late write bypassed the closed count fence' using errcode='PT113';
  exception when check_violation then
    if sqlerrm<>'This empty-crate count was closed and cannot be saved' then raise; end if;
  end;
  if (select quantity from public.empty_crate_stock where crate_type_id=v_crate)<>4
  then raise exception 'The fenced write changed physical stock before rejecting the receipt'; end if;
end;
$close_paths$;
reset role;
do $close_integrity$
begin
  if (select count(*) from private.business_empty_crate_count_fences)<>1 or
     (select count(*) from private.business_empty_crate_counts)<>4
  then raise exception 'The close or late write changed the audit ledger incorrectly'; end if;
end;
$close_integrity$;
