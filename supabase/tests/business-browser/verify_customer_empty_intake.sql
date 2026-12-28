begin;

insert into auth.users(id) values
 ('aac00000-0000-4000-8000-000000000001'),
 ('aac00000-0000-4000-8000-000000000002'),
 ('aac00000-0000-4000-8000-000000000003');
insert into private.shop_owner(user_id) values ('aac00000-0000-4000-8000-000000000003');
select private.link_legacy_shop_business();
select private.backfill_legacy_shop_rows(private.legacy_scope_snapshot());
select private.enable_legacy_write_scope(private.legacy_scope_snapshot());
insert into private.businesses(id,status) values
 ('aac00000-0000-4000-8000-000000000011','active'),
 ('aac00000-0000-4000-8000-000000000012','active');
insert into private.business_memberships(business_id,user_id,member_kind,status) values
 ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000001','owner','active'),
 ('aac00000-0000-4000-8000-000000000012','aac00000-0000-4000-8000-000000000002','owner','active');
select set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
insert into public.customers(id,business_id,name,phone) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011','Synthetic customer','08000000001');
update private.business_assortment_setup_gate set enabled=true;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
values('aac00000-0000-4000-8000-000000000031','aac00000-0000-4000-8000-000000000011','Synthetic IB','International Breweries',12,false);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family)
values('aac00000-0000-4000-8000-000000000041','aac00000-0000-4000-8000-000000000011','Synthetic Trophy',12,9300,1000,true,'Synthetic Trophy','aac00000-0000-4000-8000-000000000031','International Breweries');
-- Seed an old balance only in the disposable transaction. Restore its live
-- protection before executing any intake or cross-tenant checks.
alter table public.bottle_obligations disable trigger legacy_scope_business_write;
insert into public.bottle_obligations(customer_id,business_id,bottle_type,quantity) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011','Synthetic Trophy',18);
alter table public.bottle_obligations enable trigger legacy_scope_business_write;

set local role authenticated;
do $test$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  cust constant uuid := 'aac00000-0000-4000-8000-000000000021';
  req constant uuid := 'aac00000-0000-4000-8000-000000000051';
  dt constant date := (now() at time zone 'Africa/Lagos')::date;
  complete constant jsonb := '[{"brewery":"IB","quantity":2}]';
  loose constant jsonb := '[{"bottleType":"Synthetic Trophy","quantity":3}]';
  credits constant jsonb := '[{"bottleType":"Synthetic Trophy","quantity":15,"expectedOwed":18,"fromFullSets":12,"brewery":"IB"}]';
  receipt jsonb;
begin
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
  if public.can_record_customer_empty_intake(depot) or public.owner_customer_empty_intakes(depot,cust) is not null then
    raise exception 'Cross-depot history access';
  end if;
  begin
    perform public.record_customer_empty_intake(depot,cust,req,dt,complete,'[]',loose,credits);
    raise exception 'Cross-depot intake accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
  begin
    perform public.record_customer_empty_intake(depot,cust,req,dt,'[]','[]',loose,credits);
    raise exception 'Credited unseen full sets';
  exception when invalid_parameter_value then null; end;

  receipt := public.record_customer_empty_intake(depot,cust,req,dt,complete,'[]',loose,credits);
  if receipt #>> '{bottleCredits,0,stillOwed}' is distinct from '3' or
     receipt #>> '{complete,0,brewery}' is distinct from 'IB' or
     receipt ->>'stockPosted' is distinct from 'false' then
    raise exception 'Intake did not preserve complete sets and debt credit: %',receipt;
  end if;
  if not public.can_record_customer_empty_intake(depot) or public.owner_customer_empty_intakes(depot,cust)->0 <> receipt then
    raise exception 'Owner could not see the saved return';
  end if;
  if public.record_customer_empty_intake(depot,cust,req,dt,complete,'[]',loose,credits)<>receipt then
    raise exception 'Exact retry changed receipt';
  end if;
  begin
    perform public.record_customer_empty_intake(depot,cust,req,dt,complete,'[]',loose,'[]');
    raise exception 'Changed retry accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_customer_empty_intake(depot,cust,'aac00000-0000-4000-8000-000000000052',dt,complete,'[]',loose,credits);
    raise exception 'Stale balance accepted';
  exception when serialization_failure then null; end;
end;
$test$;
reset role;
do $ledger$
begin
  if (select quantity from public.bottle_obligations where customer_id='aac00000-0000-4000-8000-000000000021')<>3 or
     (select count(*) from private.customer_empty_intake_receipts where business_id='aac00000-0000-4000-8000-000000000011')<>1 or
     exists(select from private.customer_empty_intake_bottle_context) or
     exists(select from public.sales where business_id='aac00000-0000-4000-8000-000000000011') or
     exists(select from public.empty_crate_stock where business_id='aac00000-0000-4000-8000-000000000011') or
     exists(select from public.empty_bottle_stock where business_id='aac00000-0000-4000-8000-000000000011') then
    raise exception 'Intake did not settle the verified bottles exactly once';
  end if;
end;
$ledger$;
rollback;
