-- Start in the candidate's transaction on an isolated PostgreSQL copy only.
insert into auth.users(id) values
 ('89c00000-0000-4000-8000-000000000001'),
 ('89c00000-0000-4000-8000-000000000002'),
 ('89c00000-0000-4000-8000-000000000003');
insert into private.businesses(id,status) values
 ('89c00000-0000-4000-9000-000000000021','active'),
 ('89c00000-0000-4000-9000-000000000022','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('89c00000-0000-4000-9000-000000000021','89c00000-0000-4000-8000-000000000001','active','owner'),
 ('89c00000-0000-4000-9000-000000000022','89c00000-0000-4000-8000-000000000003','active','owner');
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,name,empty_family,pocket_count,business_id) values
 ('89c00000-0000-4000-9000-000000000031','Fixture NBL 12','NBL',12,'89c00000-0000-4000-9000-000000000021');
alter table public.crate_types enable trigger legacy_scope_business_write;
update private.business_crate_count_gate set enabled=true where singleton;
set local role authenticated;
do $closed$
begin
 perform set_config('request.jwt.claim.sub','89c00000-0000-4000-8000-000000000001',true);
 begin
  perform public.owner_count_empty_crates_from_screen(
    '89c00000-0000-4000-9000-000000000021','89c00000-0000-4000-9000-000000000101',
    '89c00000-0000-4000-9000-000000000031',3,0,current_date);
  raise exception 'Unenrolled screen admitted a count';
 exception when insufficient_privilege then null; end;
end
$closed$;
reset role;
insert into private.empty_crate_count_screen_gate(business_id,enabled)
 values('89c00000-0000-4000-9000-000000000021',true);


set local role authenticated;
do $write$
declare
 depot uuid:='89c00000-0000-4000-9000-000000000021';
 crate uuid:='89c00000-0000-4000-9000-000000000031';
 first_request uuid:='89c00000-0000-4000-9000-000000000101';
 second_request uuid:='89c00000-0000-4000-9000-000000000102';
 stale_request uuid:='89c00000-0000-4000-9000-000000000103';
 first_owner text:='89c00000-0000-4000-8000-000000000001';
begin
 perform set_config('request.jwt.claim.sub',first_owner,true);
 perform public.owner_count_empty_crates_from_screen(depot,first_request,crate,3,0,current_date);
 perform public.owner_count_empty_crates_from_screen(depot,second_request,crate,8,3,current_date);
 if public.owner_read_empty_crate_count_receipt(depot,stale_request) is distinct from '{"status":"unknown"}'::jsonb then
  raise exception 'Unknown request did not remain uncertain';
 end if;
 begin
   perform public.owner_count_empty_crates_from_screen(depot,stale_request,crate,4,3,current_date);
   raise exception 'Old count overwrote a newer count';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','89c00000-0000-4000-8000-000000000003',true);
 begin
  perform public.owner_read_empty_crate_count_receipt(depot,first_request);
  raise exception 'Foreign owner recovered receipt';
 exception when insufficient_privilege then null; end;
end
$write$;
reset role;

update private.empty_crate_count_screen_gate set enabled=false where enabled;
set local role authenticated;
select set_config('request.jwt.claim.sub','89c00000-0000-4000-8000-000000000001',true);
do $recover$
declare
 depot uuid:='89c00000-0000-4000-9000-000000000021';
 first_request uuid:='89c00000-0000-4000-9000-000000000101';
 val jsonb;
begin
 begin
  perform public.owner_count_empty_crates_from_screen(depot,first_request,
    '89c00000-0000-4000-9000-000000000031',3,0,current_date);
  raise exception 'Paused screen admitted a count';
 exception when insufficient_privilege then null; end;
 val:=public.owner_read_empty_crate_count_receipt(depot,first_request);
 if val is distinct from public.owner_read_empty_crate_count_receipt(depot,first_request)
   or val->>'status' is distinct from 'saved'
   or val->>'previous' is distinct from '0' or val->>'quantity' is distinct from '3'
   or val->>'requestId' is distinct from first_request::text
 then raise exception 'Paused receipt did not recover the original count'; end if;
 perform set_config('request.jwt.claim.sub','',true);
 begin
  perform public.owner_read_empty_crate_count_receipt(depot,first_request);
  raise exception 'Expired session recovered receipt';
 exception when insufficient_privilege then null; end;
end
$recover$;
reset role;

do $integrity$
declare depot uuid:='89c00000-0000-4000-9000-000000000021';
begin
 if (select quantity from public.empty_crate_stock where business_id=depot) is distinct from 8
  or (select count(*) from private.business_empty_crate_counts where business_id=depot) <> 2
  or has_function_privilege('anon','public.owner_read_empty_crate_count_receipt(uuid,uuid)','EXECUTE')
  or has_table_privilege('authenticated','private.business_empty_crate_counts','SELECT')
 then raise exception 'Receipt lookup changed stock/audit or broadened ACL'; end if;
end
$integrity$;
select 'PASS: exact count recovered across a newer write, pause, isolation and an expired session';
rollback;
