-- Disposable only. Preserve original shop, tenant and sales release gates.
begin;
insert into auth.users(id) values
 ('d7920000-0000-4000-8000-000000000001'),
 ('d7920000-0000-4000-8000-000000000002'),
 ('d7920000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('d7920000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('d7920000-0000-4000-9000-000000000001','setup'),
 ('d7920000-0000-4000-9000-000000000002','active');
insert into private.business_memberships(business_id,user_id,status,member_kind) values
 ('d7920000-0000-4000-9000-000000000001','d7920000-0000-4000-8000-000000000002','active','owner'),
 ('d7920000-0000-4000-9000-000000000002','d7920000-0000-4000-8000-000000000003','active','owner');
update private.business_assortment_setup_gate set enabled=true;

set local role authenticated;
select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000001',true);
select public.set_crate_swap_rules(
  public.create_legacy_crate_type('d7920000-0000-4000-a000-000000000011','Legacy 12 pocket','NB',12,null),
  array[public.create_legacy_crate_type('d7920000-0000-4000-a000-000000000012','Legacy 20 pocket','NB',20,null)]);
do $test$
begin
  if (select count(*) from public.crate_swap_rules)<>1 then
    raise exception 'Original shop rule editor is no longer compatible';
  end if;
end;
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000002',true);
select set_config('depot_rule_test.goldberg',public.create_business_crate_type(
 'd7920000-0000-4000-9000-000000000001','d7920000-0000-4000-a000-000000000001','Goldberg rehearsal','NB',12,null)::text,true);
select set_config('depot_rule_test.radler',public.create_business_crate_type(
 'd7920000-0000-4000-9000-000000000001','d7920000-0000-4000-a000-000000000002','Star Radler rehearsal','NB',20,null)::text,true);
do $test$
begin
  if has_function_privilege('anon','public.set_depot_crate_swap_rules(uuid,uuid,uuid[],uuid[])','execute')
     or has_table_privilege('authenticated','public.crate_swap_rules','insert')
     or has_table_privilege('authenticated','public.crate_swap_rules','delete') then
    raise exception 'Unexpected crate-rule write privilege';
  end if;
  begin
    perform public.set_depot_crate_swap_rules('d7920000-0000-4000-9000-000000000001',
      current_setting('depot_rule_test.goldberg')::uuid,'{}',array[current_setting('depot_rule_test.radler')::uuid]);
    raise exception 'Default-off gate allowed save';
  exception when insufficient_privilege then null;
  end;
end;
$test$;
reset role;
update private.depot_crate_rule_edit_gate set enabled=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000003',true);
select set_config('depot_rule_test.foreign',public.create_business_crate_type(
 'd7920000-0000-4000-9000-000000000002','d7920000-0000-4000-a000-000000000001','Star Radler different depot','NB',20,null)::text,true);

select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000002',true);
do $test$
declare
  a constant uuid:='d7920000-0000-4000-9000-000000000001';
  b constant uuid:='d7920000-0000-4000-9000-000000000002';
  gold constant uuid:=current_setting('depot_rule_test.goldberg')::uuid;
  radler constant uuid:=current_setting('depot_rule_test.radler')::uuid;
  foreign_crate constant uuid:=current_setting('depot_rule_test.foreign')::uuid;
begin
  begin
    perform public.set_depot_crate_swap_rules(a,gold,'{}',array[foreign_crate]);
    raise exception 'Cross-depot returned crate was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_depot_crate_swap_rules(b,foreign_crate,'{}',array[radler]);
    raise exception 'Another depot could be edited';
  exception when insufficient_privilege then null;
  end;
  if public.set_depot_crate_swap_rules(a,gold,'{}',array[radler,radler])<>array[radler]
     or public.set_depot_crate_swap_rules(a,gold,'{}',array[radler])<>array[radler] then
    raise exception 'A 20-pocket return could not be stored idempotently against a 12-pocket crate';
  end if;
  if (select count(*) from public.crate_swap_rules)<>1 or not exists(
    select 1 from public.crate_swap_rules
    where business_id=a and owed_crate_type_id=gold and returned_crate_type_id=radler
  ) then raise exception 'Rule was not stored exactly in one direction'; end if;
  begin
    perform public.set_depot_crate_swap_rules(a,gold,'{}','{}');
    raise exception 'Stale edit removed a newer rule';
  exception when serialization_failure then null;
  end;
  -- A valid removal can be replayed. Re-add to verify the foreign reader.
  perform public.set_depot_crate_swap_rules(a,gold,array[radler],'{}');
  perform public.set_depot_crate_swap_rules(a,gold,'{}',array[radler]);
end;
$test$;

select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000003',true);
do $test$
begin
  if exists(select 1 from public.crate_swap_rules) then raise exception 'Another depot can read the rule'; end if;
end;
$test$;
reset role;
update private.business_sales_gate set enabled=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','d7920000-0000-4000-8000-000000000002',true);
do $test$
begin
  begin
    perform public.set_depot_crate_swap_rules('d7920000-0000-4000-9000-000000000001',
      current_setting('depot_rule_test.goldberg')::uuid,array[current_setting('depot_rule_test.radler')::uuid],'{}');
    raise exception 'Rule edit succeeded while sales were on';
  exception when insufficient_privilege then null;
  end;
end;
$test$;
reset role;
rollback;
