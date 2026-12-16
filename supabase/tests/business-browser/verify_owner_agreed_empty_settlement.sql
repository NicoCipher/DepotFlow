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

alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(customer_id,business_id,crate_type_id,crate_type,quantity) values
 ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011',
  'aac00000-0000-4000-8000-000000000031','Synthetic IB',1);
alter table public.crate_obligations enable trigger legacy_scope_business_write;

-- A paid deposit stays on its own path, even when an agreement is offered.
alter table public.deposits disable trigger legacy_scope_business_write;
insert into public.deposits(business_id,customer_id,amount)
values ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000021',100);
alter table public.deposits enable trigger legacy_scope_business_write;
set local role authenticated;
do $deposit$
begin
  if public.preview_customer_empty_agreement('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000021') is not null then
    raise exception 'A deposit-backed customer was offered the agreement workflow';
  end if;
end;
$deposit$;
reset role;
alter table public.deposits disable trigger legacy_scope_business_write;
delete from public.deposits where business_id='aac00000-0000-4000-8000-000000000011' and customer_id='aac00000-0000-4000-8000-000000000021';
alter table public.deposits enable trigger legacy_scope_business_write;

set local role authenticated;
do $test$
declare
  depot constant uuid := 'aac00000-0000-4000-8000-000000000011';
  cust constant uuid := 'aac00000-0000-4000-8000-000000000021';
  req constant uuid := 'aac00000-0000-4000-8000-000000000051';
  dt constant date := (now() at time zone 'Africa/Lagos')::date;
  complete constant jsonb := '[{"brewery":"NB","quantity":28},{"brewery":"IB","quantity":28},{"brewery":"GN","quantity":13}]';
  accepted constant text := 'Owner accepted the pickup as settling this balance';
  snapshot jsonb;
  saved jsonb;
begin
  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
  if public.preview_customer_empty_agreement(depot,cust) is not null then raise exception 'Cross-depot preview'; end if;
  begin
    perform public.record_customer_empty_intake_by_agreement(depot,cust,req,dt,complete,'[]','[]','{}',accepted);
    raise exception 'Cross-depot agreement accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
  snapshot:=public.preview_customer_empty_agreement(depot,cust);
  if snapshot #>>'{bottles,0,quantity}' is distinct from '18' or snapshot #>>'{crates,0,quantity}' is distinct from '1' then
    raise exception 'Wrong agreement snapshot: %',snapshot;
  end if;
  begin
    perform public.record_customer_empty_intake_by_agreement(depot,cust,req,dt,complete,'[]','[]',jsonb_set(snapshot,'{bottles,0,quantity}','17'),accepted);
    raise exception 'Stale agreement snapshot accepted';
  exception when serialization_failure then null; end;
  saved:=public.record_customer_empty_intake_by_agreement(depot,cust,req,dt,complete,'[]','[]',snapshot,accepted);
  if saved ->>'settlementKind' is distinct from 'agreement'
     or saved ->'settledBalance' is distinct from snapshot
     or saved ->'complete' is distinct from complete
     or saved ->'bottleCredits' <> '[]'::jsonb or saved ->>'stockPosted' is distinct from 'false' then
    raise exception 'Wrong agreement receipt: %',saved;
  end if;
  if public.owner_customer_empty_intakes(depot,cust)->0 is distinct from saved then
    raise exception 'Owner history omitted the agreement receipt';
  end if;
  if public.record_customer_empty_intake_by_agreement(depot,cust,req,dt,complete,'[]','[]',snapshot,accepted) is distinct from saved then
    raise exception 'Agreement retry did not return original receipt';
  end if;
  begin
    perform public.record_customer_empty_intake_by_agreement(depot,cust,req,dt,'[{"brewery":"NB","quantity":28},{"brewery":"IB","quantity":29},{"brewery":"GN","quantity":13}]','[]','[]',snapshot,accepted);
    raise exception 'Changed physical counts replayed';
  exception when invalid_parameter_value then null; end;
end;
$test$;
reset role;
do $ledger$
begin
  if (select quantity from public.bottle_obligations where customer_id='aac00000-0000-4000-8000-000000000021')<>0 or
     (select quantity from public.crate_obligations where customer_id='aac00000-0000-4000-8000-000000000021')<>0 or
     (select count(*) from private.customer_agreed_empty_settlements where business_id='aac00000-0000-4000-8000-000000000011')<>1 or
     (select count(*) from private.customer_empty_intake_receipts where business_id='aac00000-0000-4000-8000-000000000011')<>1 or
     exists(select from private.customer_agreed_empty_settlement_context) or
     exists(select from public.money_owed where business_id='aac00000-0000-4000-8000-000000000011') or
     exists(select from public.empty_crate_stock where business_id='aac00000-0000-4000-8000-000000000011') or
     exists(select from public.empty_bottle_stock where business_id='aac00000-0000-4000-8000-000000000011') then
    raise exception 'Agreement did not clear only approved obligations once';
  end if;
end;
$ledger$;
-- Synthetically seed one sale recorded after the pickup and its actual bottle debt.
insert into public.business_profiles(business_id,name) values ('aac00000-0000-4000-8000-000000000011','Synthetic Depot');
alter table public.sales disable trigger legacy_scope_business_write;
alter table public.sale_items disable trigger legacy_scope_business_write;
alter table public.bottle_obligations disable trigger legacy_scope_business_write;
insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,created_at,business_date,receipt_status)
values ('aac00000-0000-4000-8000-000000000061','aac00000-0000-4000-8000-000000000011',
 'aac00000-0000-4000-8000-000000000021',100,100,now()+interval '1 minute',current_date,'valid');
insert into public.sale_items(id,business_id,sale_id,product_id,product_name,total_bottles,bottles_per_crate,
 line_total,bottles_returnable,crate_type,bottle_type,crate_type_id,crates_out,crates_returned,bottles_returned,whole_crates)
values ('aac00000-0000-4000-8000-000000000062','aac00000-0000-4000-8000-000000000011',
 'aac00000-0000-4000-8000-000000000061','aac00000-0000-4000-8000-000000000041','Synthetic Trophy',6,12,
 100,true,'Synthetic IB','Synthetic Trophy','aac00000-0000-4000-8000-000000000031',0,0,0,0);
update public.bottle_obligations set quantity=6 where business_id='aac00000-0000-4000-8000-000000000011'
 and customer_id='aac00000-0000-4000-8000-000000000021' and bottle_type='Synthetic Trophy';
alter table public.bottle_obligations enable trigger legacy_scope_business_write;
set constraints all immediate;
alter table public.sale_items enable trigger legacy_scope_business_write;
alter table public.sales enable trigger legacy_scope_business_write;
set local role authenticated;
do $linked$
declare b constant uuid:='aac00000-0000-4000-8000-000000000011';
 c constant uuid:='aac00000-0000-4000-8000-000000000021';
 s constant uuid:='aac00000-0000-4000-8000-000000000061';
 p constant uuid:='aac00000-0000-4000-8000-000000000051';
 reason constant text:='Owner accepted the saved pickup for the later recorded sale';
 actual jsonb;
begin
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
 if public.preview_linked_bottle_settlement(b,c) is not null then raise exception 'Other owner saw linked settlement'; end if;
 begin
  perform public.record_linked_bottle_settlement(b,c,s,p,'[]',reason);
  raise exception 'Other owner posted linked settlement';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
 actual:=public.preview_linked_bottle_settlement(b,c);
 if actual->>'saved' is distinct from 'false' or actual->>'saleId'<>s::text or actual->>'pickupId'<>p::text
   or actual->'bottles' is distinct from '[{"name":"Synthetic Trophy","quantity":6}]'::jsonb then
   raise exception 'Could not preview an eligible linked sale: %',actual;
 end if;
 begin
  perform public.record_linked_bottle_settlement(b,c,s,p,'[{"name":"Synthetic Trophy","quantity":5}]',reason);
  raise exception 'Changed bottle count accepted';
 exception when serialization_failure then null; end;
 if public.record_linked_bottle_settlement(b,c,s,p,actual->'bottles',reason)->>'saved' is distinct from 'true'
    or public.record_linked_bottle_settlement(b,c,s,p,actual->'bottles',reason)->>'saved' is distinct from 'true' then
   raise exception 'Linked settlement or retry not confirmed';
 end if;
 if public.preview_linked_bottle_settlement(b,c)->>'saved' is distinct from 'true' then raise exception 'No linked settlement status'; end if;
end;
$linked$;
reset role;
do $assert$
begin
 if (select count(*) from private.linked_bottle_settlements)<>1 or (select count(*) from private.customer_empty_intake_receipts)<>1
   or (select sum((e->>'quantity')::integer) from private.customer_empty_intake_receipts r,jsonb_array_elements(r.receipt->'complete') e)<>69
   or exists(select from private.brewery_surplus_empty_stock) or exists(select from public.bottle_obligations where quantity>0)
   or exists(select from public.crate_obligations where quantity>0) then
   raise exception 'Linked settlement changed stock, the pickup, or the wrong balance';
 end if;
end;
$assert$;

-- A newer sale makes the write preview disappear. It must not hide the old
-- settlement or generate a second return in the customer account.
savepoint later_sale;
alter table public.sales disable trigger legacy_scope_business_write;
insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,created_at,business_date,receipt_status)
values ('aac00000-0000-4000-8000-000000000063','aac00000-0000-4000-8000-000000000011',
 'aac00000-0000-4000-8000-000000000021',100,100,now()+interval '2 minutes',current_date,'valid');
set constraints all immediate;
alter table public.sales enable trigger legacy_scope_business_write;
set local role authenticated;
do $read_history$
declare b constant uuid:='aac00000-0000-4000-8000-000000000011';
 c constant uuid:='aac00000-0000-4000-8000-000000000021';
 receipt jsonb;
begin
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
 if public.owner_customer_empty_intakes(b,c) is not null then raise exception 'Other depot saw pickup history'; end if;
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
 if public.preview_linked_bottle_settlement(b,c) is not null then raise exception 'A later sale should remove the write preview'; end if;
 receipt:=public.owner_customer_empty_intakes(b,c);
 if jsonb_array_length(receipt) is distinct from 1
   or receipt->0->>'requestId' is distinct from 'aac00000-0000-4000-8000-000000000051'
   or receipt->0->'linkedSettlement'->>'saleId' is distinct from 'aac00000-0000-4000-8000-000000000061'
   or nullif(receipt->0->'linkedSettlement'->>'receipt','') is null
   or receipt->0->'linkedSettlement'->'saleVoided' is distinct from 'false'::jsonb
   or receipt->0->'linkedSettlement'->'bottles' is distinct from '[{"name":"Synthetic Trophy","quantity":6}]'::jsonb
   or (select sum((item->>'quantity')::integer) from jsonb_array_elements(receipt->0->'complete') item) is distinct from 69::bigint
   then raise exception 'Pickup did not retain its recorded quantity and linked settlement: %',receipt; end if;
end;
$read_history$;
reset role;
rollback to savepoint later_sale;
release savepoint later_sale;

-- Add disposable history sources and verify the combined index never writes
-- or counts the linked settlement as a second physical return.
insert into private.customer_deposit_return_visits(business_id,request_id,actor_id,customer_id,sale_id,product_id,reviewed_parts,result)
values ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000070',
 'aac00000-0000-4000-8000-000000000001','aac00000-0000-4000-8000-000000000021',
 'aac00000-0000-4000-8000-000000000061','aac00000-0000-4000-8000-000000000041','[]','{}');
alter table public.customer_opening_balances disable trigger legacy_scope_business_write;
insert into public.customer_opening_balances(business_id,customer_id,request_id,amount,business_date,crates,bottles,request_payload)
values ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000071',0,current_date,'[{"quantity":2}]','[{"quantity":12}]','{}');
alter table public.customer_opening_balances enable trigger legacy_scope_business_write;
alter table public.customer_payments disable trigger legacy_scope_business_write;
insert into public.customer_payments(business_id,customer_id,request_id,amount,owed_after,business_date,method)
values ('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000072',25,170,current_date,'cash');
alter table public.customer_payments enable trigger legacy_scope_business_write;

-- Seed an issued walk-in receipt, then attach a customer in the same depot.
insert into public.customers(id,business_id,name,phone)
values ('aac00000-0000-4000-8000-000000000081','aac00000-0000-4000-8000-000000000011','Synthetic Linked Buyer','08000000081');
alter table public.sales disable trigger legacy_scope_business_write;
alter table public.sales disable trigger capture_sale_business;
insert into public.sales(id,business_id,customer_id,total_amount,paid_amount,business_date,receipt_status,
 receipt_number,receipt_customer_name,receipt_customer_name_source,receipt_business)
values ('aac00000-0000-4000-8000-000000000082','aac00000-0000-4000-8000-000000000011',null,100,100,current_date,
 'valid','DF-FIXTURE-WALKIN','Walk-in customer','captured','{"name":"Synthetic Depot"}');
set constraints all immediate;
alter table public.sales enable trigger capture_sale_business;
alter table public.sales enable trigger legacy_scope_business_write;
insert into public.walk_in_sale_customers(business_id,sale_id,customer_id,linked_by)
values('aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000082',
 'aac00000-0000-4000-8000-000000000081','aac00000-0000-4000-8000-000000000001');
set local role authenticated;
do $index_test$
declare b constant uuid:='aac00000-0000-4000-8000-000000000011';
  owner_a constant text:='aac00000-0000-4000-8000-000000000001';
  owner_b constant text:='aac00000-0000-4000-8000-000000000002';
  all_rows jsonb; chosen jsonb;
  dt constant date:=(now() at time zone 'Africa/Lagos')::date;
begin
 perform set_config('request.jwt.claim.sub',owner_b,true);
 begin
   perform public.owner_depot_records_index(b,dt-1,dt+1,'all','',0);
   raise exception 'Cross-depot record index readable';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 all_rows:=public.owner_depot_records_index(b,dt-1,dt+1,'all','',0);
 if jsonb_array_length(all_rows)<>6 or not exists(select from jsonb_array_elements(all_rows) e where e->>'source'='payment') then raise exception 'Expected two sales, one payment, two returns and one opening balance: %',all_rows; end if;
 chosen:=public.owner_depot_records_index(b,dt-1,dt+1,'empties','synthetic customer',0);
 if jsonb_array_length(chosen)<>2 or not exists(select from jsonb_array_elements(chosen) e where e->>'source'='pickup' and e->>'sets'='69')
   or not exists(select from jsonb_array_elements(chosen) e where e->>'source'='deposit') then raise exception 'Wrong physical return history: %',chosen; end if;
 chosen:=public.owner_depot_records_index(b,dt-1,dt+1,'opening','synthetic customer',0);
 if jsonb_array_length(chosen)<>1 or chosen#>>'{0,amount}' is distinct from '0' or chosen#>>'{0,crates}' is distinct from '2'
   or chosen#>>'{0,bottles}' is distinct from '12' then raise exception 'Opening balance missing: %',chosen; end if;
 if public.owner_depot_records_index(b,dt-1,dt+1,'sale','synthetic linked buyer',0)#>>'{0,id}'
      is distinct from 'aac00000-0000-4000-8000-000000000082' then raise exception 'Sales search missed the linked customer'; end if;
 if public.owner_depot_records_index(b,dt-1,dt+1,'all','synthetic linked buyer',0) is distinct from
      public.owner_depot_records_index(b,dt-1,dt+1,'all','DF-FIXTURE-WALKIN',0) then raise exception 'Linked and receipt search differ'; end if;
 if jsonb_array_length(public.owner_depot_records_index(b,dt-1,dt+1,'all','%',0))<>0 then raise exception 'Search treated a literal wildcard as a query'; end if;
 if public.owner_depot_records_index(b,dt-1,dt+1,'all','',1)->0 is distinct from all_rows->1 then raise exception 'Pagination changed row ordering'; end if;
end;
$index_test$;
reset role;
rollback;
