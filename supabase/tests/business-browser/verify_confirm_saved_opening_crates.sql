-- Disposable test, no writing to live inventory or changing sale eligibility.
begin;
insert into auth.users(id) values ('ab970000-0000-4000-8000-000000000001'),('ab970000-0000-4000-8000-000000000002');
insert into private.businesses(id,status) values ('ab970000-0000-4000-9000-000000000001','setup'),('ab970000-0000-4000-9000-000000000002','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('ab970000-0000-4000-9000-000000000001','ab970000-0000-4000-8000-000000000001','active','owner'),
 ('ab970000-0000-4000-9000-000000000002','ab970000-0000-4000-8000-000000000002','active','owner');
update private.depot_bulk_drink_gate set business_id='ab970000-0000-4000-9000-000000000001',enabled=true;
update private.business_physical_opening_gate set enabled=true;
select set_config('test.bud',(select id::text from public.product_catalogue where name='Budweiser' and manufacturer is null),true);
select set_config('test.heineken',(select id::text from public.product_catalogue where name='Heineken' and manufacturer='NB'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab970000-0000-4000-8000-000000000001',true);
do $saved$
declare d constant uuid:='ab970000-0000-4000-9000-000000000001';
 bud uuid:=current_setting('test.bud')::uuid;
 hk uuid:=current_setting('test.heineken')::uuid;
begin
 perform public.save_depot_opening_drink_selection(d,null,array[bud,hk]);
 perform public.save_depot_bulk_drink_counts(d,jsonb_build_array(
   jsonb_build_object('id',bud,'full',2,'loose',3,'packKind','crate','packSize',12),
   jsonb_build_object('id',hk,'full',4,'loose',5,'packKind','crate','packSize',12)));
 if public.confirm_saved_opening_crates(d)->'options' is distinct from '[]' then
   raise exception 'Count-only drink was offered without a published reference';
 end if;
end $saved$;
reset role;
-- Synthetic only. The mismatched 20-pocket mapping must NOT reinterpret 12.
insert into private.crate_reference_drinks(version,catalogue_id,crate_code,bottle_group,exchange_group,setup_ready,bottle_size)
 values(1,current_setting('test.bud')::uuid,'ib-trophy12','fixture-bud','fixture-bud',true,'60 cl'),
 (1,current_setting('test.heineken')::uuid,'nb-radler20','fixture-hk','fixture-hk',true,'60 cl');
set local role authenticated;
do $owners$
declare d constant uuid:='ab970000-0000-4000-9000-000000000001';
 bud uuid:=current_setting('test.bud')::uuid;
 snapshot jsonb; updated jsonb; before_revision uuid;
begin
 snapshot:=public.confirm_saved_opening_crates(d);
 if jsonb_array_length(snapshot->'options')<>1 or not snapshot @> jsonb_build_object('options',
   jsonb_build_array(jsonb_build_object('id',bud,'fullCrates',2,'looseBottles',3,'label','Trophy crate')))
 then raise exception 'Wrong mapping review: %',snapshot; end if;
 perform set_config('request.jwt.claim.sub','ab970000-0000-4000-8000-000000000002',true);
 begin
   perform public.confirm_saved_opening_crates(d,snapshot->>'token');
   raise exception 'Another owner could confirm a depot count';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','ab970000-0000-4000-8000-000000000001',true);
 before_revision:=(snapshot#>>'{options,0,revision}')::uuid;
 perform public.correct_depot_bulk_drink_count(d,bud,before_revision,1,2);
 begin
   perform public.confirm_saved_opening_crates(d,snapshot->>'token');
   raise exception 'A stale token accepted a new count';
 exception when serialization_failure then null; end;
 snapshot:=public.confirm_saved_opening_crates(d);
 updated:=public.confirm_saved_opening_crates(d,snapshot->>'token');
 if updated is distinct from '{"confirmed":1}' then raise exception 'Expected one mapping'; end if;
 select c into updated from jsonb_array_elements(public.read_depot_bulk_drink_counts(d)) c
   where c->>'catalogueId'=bud::text;
 if not updated @> '{"needsMappingReview":false,"fullCrates":1,"looseBottles":2,"pockets":12,"countPackKind":null}'
    or updated->>'editRevision' is not distinct from snapshot#>>'{options,0,revision}'
 then raise exception 'Count did not carry forward with a new revision: %',updated; end if;
 begin
   perform public.confirm_saved_opening_crates(d,snapshot->>'token');
   raise exception 'Same confirmation was applied twice';
 exception when serialization_failure then null; end;
 if public.confirm_saved_opening_crates(d)->'options' is distinct from '[]'
   or public.can_record_business_sale(d) then raise exception 'Confirmation remained available or opened sales'; end if;
end $owners$;
reset role;
do $audit$
declare d constant uuid:='ab970000-0000-4000-9000-000000000001';
begin
 if (select count(*) from private.depot_opening_crate_confirmations where business_id=d)<>1
 or exists(select from public.products where business_id=d)
 or exists(select from public.stock where business_id=d)
 or exists(select from public.crate_types where business_id=d)
 then raise exception 'Crate confirmation lacked an audit or wrote operational data'; end if;
end $audit$;
rollback;
