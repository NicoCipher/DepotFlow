-- Disposable only. Run after the ordinary crate-matching and onboarding candidates.
begin;
insert into auth.users(id) values ('ab990000-0000-4000-8000-000000000001');
insert into private.businesses(id,status) values ('ab990000-0000-4000-9000-000000000001','setup');
insert into private.business_memberships(business_id,user_id,status,member_kind)
 values ('ab990000-0000-4000-9000-000000000001','ab990000-0000-4000-8000-000000000001','active','owner');
update private.depot_bulk_drink_gate set business_id='ab990000-0000-4000-9000-000000000001',enabled=true;
update private.business_physical_opening_gate set enabled=true;
select set_config('test.bud',(select id::text from public.product_catalogue where name='Budweiser' and manufacturer is null),true);
select set_config('test.hk',(select id::text from public.product_catalogue where name='Heineken' and manufacturer='NB'),true);
select set_config('test.legend',(select id::text from public.product_catalogue where name='Legend' and manufacturer='NB'),true);
select set_config('test.turbo',(select id::text from public.product_catalogue where name='Turbo' and manufacturer='NB'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','ab990000-0000-4000-8000-000000000001',true);
do $saved$
declare d constant uuid:='ab990000-0000-4000-9000-000000000001';
 ids text[]:=array[current_setting('test.bud'),current_setting('test.hk'),current_setting('test.legend'),current_setting('test.turbo')];
begin
 perform public.save_depot_opening_drink_selection(d,null,ids[1:3]::uuid[]);
 perform public.save_depot_bulk_drink_counts(d,(select jsonb_agg(jsonb_build_object(
  'id',id,'full',2,'loose',1,'packKind','crate','packSize',12)) from unnest(ids) id));
 perform public.correct_depot_bulk_drink_count(d,ids[1]::uuid,ids[1]::uuid,3,5);
end $saved$;
reset role;

-- Same pack + explicit exact ID can attach. Wrong size, unselected count,
-- and a generic publication without opt-in must not attach.
insert into private.crate_reference_drinks(version,catalogue_id,crate_code,bottle_group,exchange_group,setup_ready,bottle_size,auto_link_saved_counts)
 values (1,current_setting('test.bud')::uuid,'ib-trophy12','fixture-bud','fixture-bud',true,'60 cl',true),
 (1,current_setting('test.hk')::uuid,'nb-radler20','fixture-hk','fixture-hk',true,'60 cl',true),
 (1,current_setting('test.legend')::uuid,'nb12','fixture-legend','fixture-legend',true,'60 cl',false),
 (1,current_setting('test.turbo')::uuid,'nb12','fixture-turbo','fixture-turbo',true,'60 cl',true);
-- Replaying the same publication does not duplicate the audit.
update private.crate_reference_drinks set auto_link_saved_counts=true where catalogue_id=current_setting('test.bud')::uuid and version=1;
do $audit$
declare d constant uuid:='ab990000-0000-4000-9000-000000000001';
begin
 if (select count(*) from private.depot_opening_crate_auto_links where business_id=d)<>1
  or not exists(select from private.depot_opening_crate_auto_links where business_id=d and catalogue_id=current_setting('test.bud')::uuid
   and full_crates=3 and loose_bottles=5 and pockets=12 and crate_code='ib-trophy12')
  or not exists(select from private.depot_bulk_drink_counts where business_id=d and catalogue_id=current_setting('test.bud')::uuid
   and full_crates=2 and loose_bottles=1 and reference_version=1 and count_pack_kind is null)
  or exists(select from public.stock where business_id=d)
  or exists(select from private.depot_opening_crate_confirmations where business_id=d)
  or exists(select from private.business_sales_gate where enabled)
 then raise exception 'Count, audit or operating state changed unexpectedly'; end if;
 begin
  update private.crate_reference_drinks set bottle_size='55 cl'
    where catalogue_id=current_setting('test.bud')::uuid and version=1;
  raise exception 'An already linked reference was rewritten';
 exception when invalid_parameter_value then null; end;
end $audit$;
set local role authenticated;
do $owner_view$
declare d constant uuid:='ab990000-0000-4000-9000-000000000001'; rows jsonb;
begin
 rows:=public.read_depot_bulk_drink_counts(d);
 if not rows @> jsonb_build_array(jsonb_build_object('catalogueId',current_setting('test.bud'),
    'needsMappingReview',false,'fullCrates',3,'looseBottles',5,'pockets',12))
 or not rows @> jsonb_build_array(jsonb_build_object('catalogueId',current_setting('test.hk'),
    'needsMappingReview',true,'fullCrates',2,'looseBottles',1,'pockets',12))
 or jsonb_array_length(public.confirm_saved_opening_crates(d)->'options')<>1
 or public.confirm_saved_opening_crates(d)#>>'{options,0,name}' is distinct from 'Legend'
 then raise exception 'Owner review did not distinguish exact, uncertain and wrong-size counts'; end if;
end $owner_view$;
reset role;
rollback;
