begin;
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
alter table public.empty_bottle_stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
values ('e9900000-0000-4000-9000-000000000001','a7300000-0000-4000-9000-000000000001','Assembly test NB crate','NB',12);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id)
values ('e9900000-0000-4000-9000-000000000002','a7300000-0000-4000-9000-000000000001','Assembly test Goldberg',12,10000,800,true,'Assembly test Goldberg','e9900000-0000-4000-9000-000000000001');
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
values ('e9900000-0000-4000-9000-000000000001','a7300000-0000-4000-9000-000000000001','Assembly test NB crate',6);
insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
values ('a7300000-0000-4000-9000-000000000001','Assembly test Goldberg',52);
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
alter table public.empty_bottle_stock enable trigger legacy_scope_business_write;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;
update private.business_crate_count_gate set enabled=true;
update private.business_bottle_count_gate set enabled=true;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
select set_config('test.assembly_depot','a7300000-0000-4000-9000-000000000001',true),
       set_config('test.assembly_other','a7300000-0000-4000-9000-000000000002',true),
       set_config('test.assembly_product','e9900000-0000-4000-9000-000000000002',true),
       set_config('test.assembly_request','e9900000-0000-4000-9000-000000000089',true);
do $acl$
begin
 if exists(select from private.empty_set_assembly_gates) then raise exception 'Gateway enrolls a depot'; end if;
 if exists (
  select from unnest(array['anon','service_role']) as roles(r), unnest(array[
   'public.review_owner_empty_set_assembly(uuid,uuid)',
   'public.save_owner_empty_set_assembly(uuid,uuid,uuid,uuid,text,integer,integer,bigint,integer,integer,integer,date)',
   'public.check_owner_empty_set_assembly(uuid,uuid)', 'public.list_owner_empty_set_assembly_options(uuid)']) as routines(fn)
  where has_function_privilege(r,fn,'EXECUTE')
 ) or has_table_privilege('authenticated','private.empty_set_assembly_receipts','SELECT')
   or has_table_privilege('authenticated','private.empty_set_assembly_gates','UPDATE')
   or has_function_privilege('authenticated','private.assemble_confirmed_empty_sets(uuid,uuid,uuid,uuid,text,integer,integer,bigint,integer,integer,integer,date)','EXECUTE') then
    raise exception 'Client acquired private privileges';
 end if;
end
$acl$;

set local role authenticated;
do $off$
begin
 if public.list_owner_empty_set_assembly_options(current_setting('test.assembly_depot')::uuid) is distinct from '[]'::jsonb
 then raise exception 'Paused gateway offered options'; end if;
 perform public.review_owner_empty_set_assembly(current_setting('test.assembly_depot')::uuid,current_setting('test.assembly_product')::uuid);
 raise exception 'Signed-in owner got a preview while disabled';
exception when insufficient_privilege then null;
end
$off$;
reset role;
insert into private.empty_set_assembly_gates values (current_setting('test.assembly_depot')::uuid,true);
-- Move a validated physical shell to checkout reserve before the owner reviews.
do $reserve$
declare d uuid:=current_setting('test.assembly_depot')::uuid;
 c uuid:='e9900000-0000-4000-9000-000000000001';
 v_revision bigint;
begin
 select packing_count_revision into strict v_revision from public.empty_crate_stock where business_id=d and crate_type_id=c;
 perform private.reclassify_reviewed_packing_bare_crates(d,gen_random_uuid(),c,6,1,v_revision);
end
$reserve$;

set local role authenticated;
do $owner$
declare d uuid:=current_setting('test.assembly_depot')::uuid;
 other uuid:=current_setting('test.assembly_other')::uuid;
 p uuid:=current_setting('test.assembly_product')::uuid;
 r uuid:=current_setting('test.assembly_request')::uuid;
 v jsonb; saved jsonb; c uuid; dt date; rev bigint;
begin
 if public.list_owner_empty_set_assembly_options(d) is distinct from
      jsonb_build_array(jsonb_build_object('productId',p,'bottleType','Assembly test Goldberg')) then
  raise exception 'Eligible exact options did not match depot stock';
 end if;
 v:=public.review_owner_empty_set_assembly(d,p);
 c:=(v->>'crateTypeId')::uuid; rev:=(v->>'crateRevision')::bigint; dt:=(v->>'businessDate')::date;
 if not v @> '{"typedCrates":5,"looseBottles":52,"pockets":12}' or jsonb_typeof(v->'crateRevision')<>'string'
  or v ? 'verifiedBareCrates' or v ? 'checkoutReserve' then raise exception 'Review misrepresented eligible stock: %',v; end if;
 if public.check_owner_empty_set_assembly(d,r) is distinct from '{"status":"not_seen"}'::jsonb then raise exception 'Unsaved request looked saved'; end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 if public.list_owner_empty_set_assembly_options(d) is distinct from '[]'::jsonb then
   raise exception 'Second owner could list eligible products';
 end if;
 begin
  perform public.review_owner_empty_set_assembly(d,p);
  raise exception 'Second owner could read the depot preview';
 exception when insufficient_privilege then null; end;
 begin
  perform public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,4,4,dt);
  raise exception 'Second owner could change the depot stock';
 exception when insufficient_privilege then null; end;
 begin
  perform public.review_owner_empty_set_assembly(other,p);
  raise exception 'An unenrolled depot could get a review';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 begin
  perform public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,3,4,dt);
  raise exception 'Owner could pack without confirming four bare shells';
 exception when invalid_parameter_value then null; end;
 saved:=public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,4,4,dt);
 if not saved @> '{"completeSetsAdded":4,"looseBottlesRemaining":4,"typedCratesRemaining":1}'
  or public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,4,4,dt) is distinct from saved
  or public.check_owner_empty_set_assembly(d,r) is distinct from jsonb_build_object('status','saved','receipt',saved)
 then raise exception 'Authenticated save or replay returned wrong receipt'; end if;
 if public.list_owner_empty_set_assembly_options(d) is distinct from '[]'::jsonb then
  raise exception 'Options still promoted packing without enough loose bottles';
 end if;
 begin
  perform public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,4,3,dt);
  raise exception 'A changed retry was accepted';
 exception when invalid_parameter_value then null; end;
 perform set_config('test.assembly_review',v::text,true);
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.check_owner_empty_set_assembly(d,r);
  raise exception 'Second owner could read the saved receipt';
 exception when insufficient_privilege then null; end;
end
$owner$;
reset role;
do $verify$
declare d uuid:=current_setting('test.assembly_depot')::uuid;
 c uuid:='e9900000-0000-4000-9000-000000000001';
begin
 if (select count(*) from private.empty_set_assembly_receipts where business_id=d)<>1
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=c) is distinct from 1
  or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=c) is distinct from 1
  or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='Assembly test Goldberg') is distinct from 4
 then raise exception 'Signed-in flow changed reserve or double-saved'; end if;
end
$verify$;
update private.empty_set_assembly_gates set enabled=false;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
set local role authenticated;
do $recovery$
declare d uuid:=current_setting('test.assembly_depot')::uuid;
 r uuid:=current_setting('test.assembly_request')::uuid;
 v jsonb:=current_setting('test.assembly_review')::jsonb;
 c uuid:=(v->>'crateTypeId')::uuid; p uuid:=(v->>'productId')::uuid;
 rev bigint:=(v->>'crateRevision')::bigint; dt date:=(v->>'businessDate')::date;
 receipt jsonb;
begin
 receipt:=public.check_owner_empty_set_assembly(d,r);
 if receipt->>'status' is distinct from 'saved'
  or public.save_owner_empty_set_assembly(d,r,p,c,'Assembly test Goldberg',12,5,rev,52,4,4,dt) is distinct from receipt->'receipt'
 then raise exception 'Pause hid a prior commit'; end if;
 begin
  perform public.save_owner_empty_set_assembly(d,gen_random_uuid(),p,c,'Assembly test Goldberg',12,5,rev,52,4,4,dt);
  raise exception 'Pause allowed a fresh request';
 exception when insufficient_privilege then null; end;
end
$recovery$;
reset role;
update private.business_memberships set status='disabled'
 where business_id=current_setting('test.assembly_depot')::uuid;
set local role authenticated;
do $revoked$
begin
 perform public.check_owner_empty_set_assembly(current_setting('test.assembly_depot')::uuid,current_setting('test.assembly_request')::uuid);
 raise exception 'Disabled owner could still read a receipt';
exception when insufficient_privilege then null;
end
$revoked$;
reset role;
rollback;
