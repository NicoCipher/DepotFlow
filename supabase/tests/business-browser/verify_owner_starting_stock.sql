-- Rollback-only fixture for two newly invited depots. No production Auth/email.
begin;
insert into auth.users(id) values('ab980000-0000-4000-8000-000000000009');
insert into private.shop_owner(user_id) values('ab980000-0000-4000-8000-000000000009');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
alter table auth.users add column if not exists email text;
grant usage on schema auth to supabase_auth_admin;
grant insert on auth.users to supabase_auth_admin;
select private.prepare_business_invitation('ab980000-0000-4000-9000-000000000011','a@example.test','Harbour Test Depot','12 Test Road','08000000011');
select private.prepare_business_invitation('ab980000-0000-4000-9000-000000000012','b@example.test','Second Test Depot','14 Test Road','08000000012');
set session authorization supabase_auth_admin;
insert into auth.users(id,email) values('ab980000-0000-4000-8000-000000000001','a@example.test');
insert into auth.users(id,email) values('ab980000-0000-4000-8000-000000000002','b@example.test');
set session authorization postgres;
select set_config('test.depot_a',private.provision_invited_business('ab980000-0000-4000-9000-000000000011')->>'businessId',true);
select set_config('test.depot_b',private.provision_invited_business('ab980000-0000-4000-9000-000000000012')->>'businessId',true);
-- Common released capabilities, not per-depot overrides.
update private.business_assortment_setup_gate set enabled=true;
update private.business_physical_opening_gate set enabled=true;
update private.business_product_stock_count_gate set enabled=true;
update private.business_crate_count_gate set enabled=true;
update private.business_bottle_count_gate set enabled=true;
update private.business_opening_readiness_gate set enabled=true;
select set_config('test.zero',(select id::text from public.product_catalogue where name='Budweiser' and manufacturer is null),true);
select set_config('test.uncounted',(select id::text from public.product_catalogue where name='33' and manufacturer='NB'),true);
select set_config('test.gold',(select id::text from public.product_catalogue where name='Goldberg' and manufacturer='NB'),true);
set local role authenticated;
do $two_owners$
declare
 a constant uuid:=current_setting('test.depot_a')::uuid;
 b constant uuid:=current_setting('test.depot_b')::uuid;
 gold constant uuid:=current_setting('test.gold')::uuid;
 z constant uuid:=current_setting('test.zero')::uuid;
 uncounted constant uuid:=current_setting('test.uncounted')::uuid;
 login constant text:='ab980000-0000-4000-8000-00000000000';
 d uuid; sel uuid; review jsonb; posted jsonb; v_patch jsonb; v_revision uuid; n integer;
begin
 for n in 1..2 loop
  d:=case n when 1 then a else b end;
  perform set_config('request.jwt.claim.sub',login||n,true);
  if public.read_depot_bulk_drink_counts(d) is null or public.can_record_business_sale(d) then
   raise exception 'Normal invitation did not grant setup or opened sales';
  end if;
  if public.read_depot_bulk_drink_counts(case n when 1 then b else a end) is not null then
   raise exception 'An invite granted another depot’s setup';
  end if;
  if public.owner_starting_stock(d)->>'state' is distinct from 'blocked' then raise exception 'Incomplete drafts were postable'; end if;
  sel:=(public.save_depot_opening_drink_selection(d,null,array[gold,z,uncounted])->>'revision')::uuid;
  perform public.save_depot_bulk_drink_counts(d,jsonb_build_array(jsonb_build_object('id',gold,'full',n,'loose',3),jsonb_build_object('id',z,'full',0,'loose',0,'packKind','crate','packSize',12)));
  perform public.save_depot_opening_returns(d,1,null,'{"NB":{"complete:nb":2},"IB":{},"GN":{}}');
  v_patch:=jsonb_build_object('id',gold,'revision',null,'kind','crate','units',12,'cost',8600,'selling',10000,'loose',null);
  if public.owner_starting_stock(d)->>'state' is distinct from 'blocked' then
   raise exception 'Uncounted selected drink was dropped with the checked zero';
  end if;
  sel:=(public.save_depot_opening_drink_selection(d,sel,array[gold,z])->>'revision')::uuid;
  select (v->>'revision')::uuid into v_revision from jsonb_array_elements(public.read_depot_opening_price_drafts(d)->'rows') v
    where v->>'id'=gold::text;
  perform public.save_depot_opening_price_drafts(d,sel,jsonb_build_array(v_patch||jsonb_build_object('revision',v_revision)));
  begin
   perform public.record_business_buying_cost(d,gen_random_uuid(),gold,8600,current_date);
   raise exception 'Ordinary cost write passed with general gate off';
  exception when insufficient_privilege then null; end;
  review:=public.owner_starting_stock(d);
  if not review @> '{"state":"ready","count":1,"deferredCount":1}' or
    (review#>>'{items,0,id}') is distinct from gold::text then raise exception 'Checked zero or wrong SKU in review: %',review; end if;
  -- A formerly checked-zero draft that becomes positive must never be
  -- silently omitted, even if an older tab holds a valid prior review.
  begin
   perform public.correct_depot_bulk_drink_count(d,z,z,0,1);
   if public.owner_starting_stock(d,review->>'reviewToken')->>'state' is distinct from 'blocked' then
    raise exception 'Old token excluded stock that is now positive';
   end if;
   raise exception using errcode='PT231',message='Discard count drift scenario';
  exception when sqlstate 'PT231' then null; end;
  if review->>'state' is distinct from 'ready' then raise exception 'Saved draft not ready: %',review; end if;
  perform set_config('request.jwt.claim.sub',login||(3-n),true);
  begin
   perform public.owner_starting_stock(d,review->>'reviewToken');
   raise exception 'Different owner could post';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',login||n,true);
  select (v->>'revision')::uuid into v_revision from jsonb_array_elements(public.read_depot_opening_price_drafts(d)->'rows') v
    where v->>'id'=gold::text;
  perform public.save_depot_opening_price_drafts(d,sel,jsonb_build_array(v_patch||jsonb_build_object('selling',10100,'revision',v_revision)));
  begin
   perform public.owner_starting_stock(d,review->>'reviewToken');
   raise exception 'A stale review posted after the saved price changed';
  exception when serialization_failure then null; end;
  review:=public.owner_starting_stock(d);
  posted:=public.owner_starting_stock(d,review->>'reviewToken');
  if not posted @> '{"state":"posted","count":1,"deferredCount":1}' or public.owner_starting_stock(d,review->>'reviewToken') is distinct from posted
    or public.can_record_business_sale(d)
  then raise exception 'Posted stock did not replay or sales opened early'; end if;
 end loop;
end;
$two_owners$;
reset role;
do $effects$
declare a constant uuid:=current_setting('test.depot_a')::uuid; b constant uuid:=current_setting('test.depot_b')::uuid;
begin
 if (select count(*) from private.owner_starting_stock_receipts where business_id in(a,b))<>2
  or (select sum(total_bottles) from public.stock where business_id=a) is distinct from 15::bigint
  or (select sum(total_bottles) from public.stock where business_id=b) is distinct from 27::bigint
  or exists(select from public.products where business_id in(a,b) and catalogue_product_id=current_setting('test.zero')::uuid)
  or (select count(*) from private.depot_bulk_drink_counts where business_id in(a,b)
    and catalogue_id=current_setting('test.zero')::uuid and full_crates=0 and loose_bottles=0)<>2
  or (select count(*) from private.owner_starting_stock_receipts where business_id in(a,b)
    and receipt->'deferredCheckedZero'=jsonb_build_array(current_setting('test.zero')))<>2
  or exists(select from public.empty_crate_stock where business_id in(a,b))
  or exists(select from public.sales where business_id in(a,b))
  or exists(select from private.depot_bulk_drink_gate where enabled)
  or (select count(*) from public.product_cost_history where business_id in(a,b) and cost_price=8600
     and effective_on=(now() at time zone 'Africa/Lagos')::date)<>2
  or exists(select from private.owner_opening_cost_context)
  or exists(select from private.business_cost_history_gate where enabled)
  or exists(select from private.business_sales_gate where enabled)
 then raise exception 'Unexpected stock, returns, sales or shared gate effect'; end if;
 begin
  update private.businesses set status='active' where id=a;
  raise exception 'A stock receipt enabled activation';
 exception when insufficient_privilege then null; end;
end;
$effects$;
rollback;
