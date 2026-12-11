-- Disposable acceptance for priced multi-drink purchases.
-- All owner grants/gates, stock and historical receipts are rolled back.
begin;

insert into auth.users(id) values
 ('89f00000-0000-4000-8000-000000000001'),
 ('89f00000-0000-4000-8000-000000000002'),
 ('89f00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id)
 values('89f00000-0000-4000-8000-000000000001');
select private.link_legacy_shop_business();
insert into public.crate_types(id,name,empty_family,pocket_count)
 values('89f00000-0000-4000-9000-000000000010','Legacy 12 crate','NB',12);
insert into public.products(
 id,name,bottles_per_crate,full_crate_price,bottles_returnable,bottle_type,crate_type_id
) values(
 '89f00000-0000-4000-9000-000000000011','Legacy drink',12,10000,true,'legacy-12',
 '89f00000-0000-4000-9000-000000000010'
);
insert into public.stock(product_id,total_bottles)
 values('89f00000-0000-4000-9000-000000000011',7);
insert into public.empty_crate_stock(crate_type_id,quantity)
 values('89f00000-0000-4000-9000-000000000010',3);

select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
do $validate$
declare r record;n int:=0;
begin
 for r in select ns.nspname s,c.relname t,k.conname
 from pg_constraint k
 join pg_class c on c.oid=k.conrelid
 join pg_namespace ns on ns.oid=c.relnamespace
 join private.legacy_scope_tables() tab
  on tab.schema_name=ns.nspname and tab.table_name=c.relname
 where k.contype='f' and left(k.conname,7)='tenant_'
 loop
  execute format('alter table %I.%I validate constraint %I',r.s,r.t,r.conname);
  n:=n+1;
 end loop;
 if n<>31 then raise exception 'Missing tenant foreign keys %',n;end if;
end;
$validate$;
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());

insert into private.businesses(id,status) values
 ('89f00000-0000-4000-9000-000000000021','active'),
 ('89f00000-0000-4000-9000-000000000022','active');
insert into private.business_memberships(business_id,user_id,status,member_kind)
values
 ('89f00000-0000-4000-9000-000000000021',
  '89f00000-0000-4000-8000-000000000002','active','owner'),
 ('89f00000-0000-4000-9000-000000000022',
  '89f00000-0000-4000-8000-000000000003','active','owner');

-- Product/crate enrollment is still blocked in the application. These
-- values are disposable ADMIN fixture setup, not authorization bypasses
-- available to a new owner.
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
alter table public.empty_bottle_stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,name,empty_family,pocket_count,business_id)
values
 ('89f00000-0000-4000-9000-000000000031','A Heineken 12','NB',12,
  '89f00000-0000-4000-9000-000000000021'),
 ('89f00000-0000-4000-9000-000000000032','B Gulder 12','NB',12,
  '89f00000-0000-4000-9000-000000000022');
insert into public.products(
 id,name,bottles_per_crate,full_crate_price,bottles_returnable,
 bottle_type,crate_type_id,business_id
) values
 ('89f00000-0000-4000-9000-000000000041','A Heineken',12,12000,true,'a-12',
  '89f00000-0000-4000-9000-000000000031',
  '89f00000-0000-4000-9000-000000000021'),
 ('89f00000-0000-4000-9000-000000000042','B Gulder',12,12000,false,null,
  '89f00000-0000-4000-9000-000000000032',
  '89f00000-0000-4000-9000-000000000022');
insert into public.stock(product_id,total_bottles,business_id)
values
 ('89f00000-0000-4000-9000-000000000041',24,
  '89f00000-0000-4000-9000-000000000021'),
 ('89f00000-0000-4000-9000-000000000042',50,
  '89f00000-0000-4000-9000-000000000022');
insert into public.empty_crate_stock(crate_type_id,crate_type,quantity,business_id)
values
 ('89f00000-0000-4000-9000-000000000031','A Heineken 12',5,
  '89f00000-0000-4000-9000-000000000021'),
 ('89f00000-0000-4000-9000-000000000032','B Gulder 12',4,
  '89f00000-0000-4000-9000-000000000022');

insert into public.products(id,name,bottles_per_crate,full_crate_price,bottles_returnable,bottle_type,crate_type_id,business_id)
values('89f00000-0000-4000-9000-000000000043','A Second Drink',12,15000,true,'a-12',
       '89f00000-0000-4000-9000-000000000031','89f00000-0000-4000-9000-000000000021');
insert into public.products(id,name,bottles_per_crate,full_crate_price,bottles_returnable,crate_type_id,business_id)
values('89f00000-0000-4000-9000-000000000044','A Non-returnable Pack',12,15000,false,
       '89f00000-0000-4000-9000-000000000031','89f00000-0000-4000-9000-000000000021');
insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
values('89f00000-0000-4000-9000-000000000021','a-12',10);
alter table public.empty_bottle_stock enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.crate_types enable trigger legacy_scope_business_write;

set local role authenticated;
select set_config('request.jwt.claim.sub','89f00000-0000-4000-8000-000000000002',true);
do $gate$
begin
  if public.stock_delivery_overview('89f00000-0000-4000-9000-000000000021') is not null then
    raise exception 'Gated purchase route leaked data';
  end if;
end;
$gate$;
reset role;
update private.business_receiving_gate set enabled=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','89f00000-0000-4000-8000-000000000002',true);
do $purchase$
declare
  v_depot uuid:='89f00000-0000-4000-9000-000000000021';
  v_id uuid:='89f00000-0000-4000-9000-000000000101';
  v_date date:='2026-12-07';
  v_lines jsonb:='[
    {"product_id":"89f00000-0000-4000-9000-000000000041","crates":2,"cost_per_crate":8000,"expected_stock":24,"expects_empties":true,"expected_empties":5,"bottles_per_crate":12,"crate_type_id":"89f00000-0000-4000-9000-000000000031"},
    {"product_id":"89f00000-0000-4000-9000-000000000043","crates":1,"cost_per_crate":9000,"expected_stock":0,"expects_empties":true,"expected_empties":3,"bottles_per_crate":12,"crate_type_id":"89f00000-0000-4000-9000-000000000031"}
  ]';
  v_saved jsonb;
begin
  if public.stock_delivery_overview('89f00000-0000-4000-9000-000000000022') is not null
    or public.stock_delivery_overview(null) is not null then
    raise exception 'Owner can see another depot purchases';
  end if;
  begin
    perform public.record_stock_delivery(v_depot,v_id,v_date,jsonb_set(v_lines,'{1,expected_stock}','1'));
    raise exception 'Accepted stale second drink';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.record_stock_delivery(v_depot,v_id,v_date,jsonb_set(v_lines,'{1,cost_per_crate}','0'));
    raise exception 'Accepted free purchase';
  exception when invalid_parameter_value then null;
  end;
  v_saved:=public.record_stock_delivery(v_depot,v_id,v_date,v_lines);
  if v_saved->>'total'<>'25000' or v_saved#>>'{lines,1,costPerCrate}'<>'9000'
    or public.record_stock_delivery(v_depot,v_id,v_date,v_lines) is distinct from v_saved
    or public.stock_delivery_overview(v_depot)#>'{recent,0}' is distinct from v_saved then
    raise exception 'Receipt or replay does not preserve costs';
  end if;
  v_saved:=public.record_stock_delivery(v_depot,'89f00000-0000-4000-9000-000000000103',v_date,
    '[{"product_id":"89f00000-0000-4000-9000-000000000044","crates":3,"cost_per_crate":7000,"expected_stock":0,"expected_empties":0,"expects_empties":false,"bottles_per_crate":12,"crate_type_id":"89f00000-0000-4000-9000-000000000031"}]');
  if v_saved#>>'{lines,0,returnable}' is distinct from 'false' then
    raise exception 'Pack receipt did not preserve no-empties status';
  end if;
  begin
    perform public.record_stock_delivery(v_depot,gen_random_uuid(),v_date,jsonb_set(v_lines,'{0,expects_empties}','false'));
    raise exception 'Returnable drink skipped empties';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.record_stock_delivery(v_depot,v_id,v_date,jsonb_set(v_lines,'{0,cost_per_crate}','8001'));
    raise exception 'Accepted changed cost on same request';
  exception when invalid_parameter_value then null;
  end;
  v_lines:='[{"product_id":"89f00000-0000-4000-9000-000000000041","crates":0,"loose_bottles":6,"extra_crates_out":1,"empty_bottles_out":5,"expected_empty_bottles":10,"cost_per_crate":8451,"expected_stock":48,"expects_empties":true,"expected_empties":2,"bottles_per_crate":12,"crate_type_id":"89f00000-0000-4000-9000-000000000031"}]';
  v_id:='89f00000-0000-4000-9000-000000000104';
  begin
    perform public.record_stock_delivery(v_depot,v_id,v_date,jsonb_set(v_lines,'{0,expected_empty_bottles}','11'));
    raise exception 'Stale loose empty balance was accepted';
  exception when invalid_parameter_value then null; end;
  if (public.stock_delivery_attempt(v_depot,v_id,v_date,v_lines)->>'matches')<>'true'
    or (public.stock_delivery_attempt(v_depot,gen_random_uuid(),v_date,v_lines)->>'matches')<>'false'
  then raise exception 'A second attempt could replace the first'; end if;
  v_saved:=public.commit_stock_delivery_attempt(v_depot,v_id);
  if public.dismiss_stock_delivery_attempt(v_depot,v_id,false)
    or public.stock_delivery_attempt(v_depot)->'receipt' is distinct from v_saved
    or public.commit_stock_delivery_attempt(v_depot,v_id) is distinct from v_saved
  then raise exception 'Lost-response recovery failed'; end if;
  if (v_saved->>'total')::numeric<>4225.50
    or v_saved#>>'{lines,0,emptyBottlesOut}'<>'5' or v_saved#>>'{lines,0,extraCratesOut}'<>'1' or v_saved#>>'{lines,0,looseBottles}'<>'6'
    or public.record_stock_delivery(v_depot,v_id,v_date,v_lines) is distinct from v_saved then
    raise exception 'Half-crate purchase cost or retry mismatch';
  end if;
end;
$purchase$;
reset role;
update private.business_receiving_gate set enabled=false;
set local role authenticated;
select set_config('request.jwt.claim.sub','89f00000-0000-4000-8000-000000000003',true);
do $other$
begin
  if public.stock_delivery_attempt('89f00000-0000-4000-9000-000000000021') is not null
    then raise exception 'Another owner recovered the wrong receipt'; end if;
end;
$other$;
select set_config('request.jwt.claim.sub','89f00000-0000-4000-8000-000000000002',true);
do $resume$
declare
  depot uuid:='89f00000-0000-4000-9000-000000000021';
  req uuid:='89f00000-0000-4000-9000-000000000104';
begin
  if public.stock_delivery_attempt(depot)->'receipt' is distinct from public.commit_stock_delivery_attempt(depot,req)
    or not public.dismiss_stock_delivery_attempt(depot,req,true) or public.stock_delivery_attempt(depot) is not null
    then raise exception 'Saved receipt did not recover and close while receiving was paused'; end if;
  begin
    perform public.commit_stock_delivery_attempt(depot,req);
    raise exception 'Dismissed attempt can still commit';
  exception when insufficient_privilege then null; end;
end;
$resume$;
select set_config('request.jwt.claim.sub','89f00000-0000-4000-8000-000000000001',true);
do $legacy$
declare
  v_receipt jsonb;
begin
  v_receipt:=public.record_stock_delivery(null,'89f00000-0000-4000-9000-000000000102','2026-12-07',
    '[{"product_id":"89f00000-0000-4000-9000-000000000011","crates":1,"loose_bottles":6,"cost_per_crate":7000,"expected_stock":7,"expects_empties":true,"expected_empties":3,"bottles_per_crate":12,"crate_type_id":"89f00000-0000-4000-9000-000000000010"}]');
  if v_receipt->>'total'<>'10500' or public.stock_delivery_overview(null)#>'{recent,0}' is distinct from v_receipt then
    raise exception 'Legacy shop did not use shared purchase receipts';
  end if;
end;
$legacy$;
reset role;
do $verify$
begin
  if (select count(*) from private.stock_deliveries)<>4
    or (select count(*) from public.stock_movements where movement_type='receive')<>6
    or (select total_bottles from public.stock where product_id='89f00000-0000-4000-9000-000000000041')<>54
    or (select total_bottles from public.stock where product_id='89f00000-0000-4000-9000-000000000043')<>12
    or (select total_bottles from public.stock where product_id='89f00000-0000-4000-9000-000000000044')<>36
    or (select quantity from public.empty_crate_stock where crate_type_id='89f00000-0000-4000-9000-000000000031')<>1
    or (select total_bottles from public.stock where product_id='89f00000-0000-4000-9000-000000000011')<>25
    or (select quantity from public.empty_crate_stock where crate_type_id='89f00000-0000-4000-9000-000000000010')<>2
    or (select count(*) from public.stock_movements where movement_type='receive' and crates=0 and loose_bottles=6)<>2
    or (select quantity from public.empty_bottle_stock where business_id='89f00000-0000-4000-9000-000000000021' and bottle_type='a-12')<>5
    or exists (select 1 from private.purchase_empty_out_context)
    or has_table_privilege('authenticated','private.purchase_empty_out_context','INSERT')
    or (select full_crate_price from public.products where id='89f00000-0000-4000-9000-000000000041')<>12000
    or has_table_privilege('authenticated','private.stock_deliveries','UPDATE')
    or has_function_privilege('anon','public.record_stock_delivery(uuid,uuid,date,jsonb)','EXECUTE')
  then raise exception 'Purchase stock, selling price, or ownership invariant failed';
  end if;
end;
$verify$;
rollback;
