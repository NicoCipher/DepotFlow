-- Run only on the disposable checkout baseline; every operation rolls back.
begin;
alter table public.crate_types disable trigger legacy_scope_business_write;
alter table public.products disable trigger legacy_scope_business_write;
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count)
select ('e7700000-0000-4000-9000-00000000000'||n)::uuid,'a7300000-0000-4000-9000-000000000001',name,family,pockets
from (values (1,'Demo regular NB','NB',12),(2,'Trophy crate','International Breweries',12),
  (3,'Flying Fish crate','International Breweries',20),(4,'Demo Guinness','Guinness',24)) t(n,name,family,pockets);
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id)
select ('e7700000-0000-4000-9000-00000000001'||n)::uuid,c.business_id,t.name,c.pocket_count,11000,800,true,t.name,c.id
from (values (1,'Demo Lager'),(2,'Test Trophy'),(3,'Test Flying Fish'),(4,'Demo Malta')) t(n,name)
join public.crate_types c on c.id=('e7700000-0000-4000-9000-00000000000'||n)::uuid;
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
 values('e7700000-0000-4000-9000-000000000002','a7300000-0000-4000-9000-000000000001','Trophy crate',3),
 ('e7700000-0000-4000-9000-000000000003','a7300000-0000-4000-9000-000000000001','Flying Fish crate',2);
alter table public.crate_types enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
update private.full_checkout_pilot set business_id='a7300000-0000-4000-9000-000000000001',enabled=true where singleton;

set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $accept$
declare
  d uuid:='a7300000-0000-4000-9000-000000000001';
  c uuid:='a7300000-0000-4000-9000-000000000051';
  saved_req uuid:=gen_random_uuid();
  returned_req uuid:=gen_random_uuid();
  dt date:=(now() at time zone 'Africa/Lagos')::date;
  brought jsonb:='[{"brewery":"NB","quantity":2},{"brewery":"IB","quantity":4},{"brewery":"GN","quantity":1}]';
  received jsonb;
  lines jsonb:='[
    {"product_id":"e7700000-0000-4000-9000-000000000011","crates":1,"cost_per_crate":10000,"expected_stock":0,"expected_empties":0,"brewery_returns_out":1,"expected_brewery_returns":2,"expects_empties":true,"bottles_per_crate":12,"crate_type_id":"e7700000-0000-4000-9000-000000000001"},
    {"product_id":"e7700000-0000-4000-9000-000000000012","crates":3,"cost_per_crate":10000,"expected_stock":0,"expected_empties":3,"brewery_returns_out":1,"expected_brewery_returns":4,"alternate_crates_out":1,"expected_alternate_crates":2,"alternate_crate_id":"e7700000-0000-4000-9000-000000000003","expects_empties":true,"bottles_per_crate":12,"crate_type_id":"e7700000-0000-4000-9000-000000000002"},
    {"product_id":"e7700000-0000-4000-9000-000000000013","crates":2,"cost_per_crate":10000,"expected_stock":0,"expected_empties":0,"brewery_returns_out":1,"expected_brewery_returns":3,"alternate_crates_out":1,"expected_alternate_crates":2,"alternate_crate_id":"e7700000-0000-4000-9000-000000000002","expects_empties":true,"bottles_per_crate":20,"crate_type_id":"e7700000-0000-4000-9000-000000000003"},
    {"product_id":"e7700000-0000-4000-9000-000000000014","crates":1,"cost_per_crate":10000,"expected_stock":0,"expected_empties":0,"brewery_returns_out":1,"expected_brewery_returns":1,"expects_empties":true,"bottles_per_crate":24,"crate_type_id":"e7700000-0000-4000-9000-000000000004"}
  ]';
begin
  received:=public.record_customer_empty_intake(d,c,returned_req,dt,brought,'[]','[]','[]');
  if received->>'stockPosted' is distinct from 'true'
    or public.record_customer_empty_intake(d,c,returned_req,dt,brought,'[]','[]','[]') is distinct from received
    or public.stock_delivery_overview(d)->'returnedCrateStock' is distinct from '{"NB":2,"IB":4,"GN":1}'::jsonb then
    raise exception 'Customer return did not credit all three breweries exactly once'; end if;
  perform public.record_brewery_surplus_empty_stock(d,returned_req,'{"NB":2,"IB":4,"GN":1}');
  begin
    perform public.record_brewery_surplus_empty_stock(d,returned_req,'{"NB":1}');
    raise exception 'Manual post changed already credited pool';
  exception when unique_violation then null; end;
  begin
    perform public.record_stock_delivery(d,gen_random_uuid(),dt,jsonb_set(lines,'{2,expected_brewery_returns}','4'));
    raise exception 'Stale IB pool accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_stock_delivery(d,gen_random_uuid(),dt,jsonb_set(lines,'{1,alternate_crate_id}','"e7700000-0000-4000-9000-000000000004"'));
    raise exception 'Guinness was accepted for an identified IB swap';
  exception when invalid_parameter_value then null; end;
  if public.stock_delivery_overview(d)->'returnedCrateStock' is distinct from '{"NB":2,"IB":4,"GN":1}'::jsonb
    or (select quantity from public.empty_crate_stock where crate_type_id='e7700000-0000-4000-9000-000000000002')<>3 then
    raise exception 'A failed later line lost earlier empties'; end if;
  if public.stock_delivery_attempt(d,saved_req,dt,lines)->>'matches' is distinct from 'true' then
    raise exception 'Could not prepare a durable purchase attempt'; end if;
  received:=public.commit_stock_delivery_attempt(d,saved_req);
  if public.commit_stock_delivery_attempt(d,saved_req) is distinct from received or received->>'total'<>'70000'
    or received#>>'{lines,1,breweryReturnsOut}'<>'1' or received#>>'{lines,2,brewery}'<>'IB'
    or received#>>'{lines,1,alternateCrateName}' is distinct from 'Flying Fish crate'
    or received#>>'{lines,2,alternateCrateName}' is distinct from 'Trophy crate'
    or public.stock_delivery_overview(d)->'returnedCrateStock' is distinct from '{"NB":1,"IB":2}'::jsonb
    or public.owner_brewery_surplus_empty_stock(d,false)->'totals' is distinct from '{"NB":1,"IB":2}'::jsonb then
    raise exception 'Save/replay, cost, depleted pool, or pool visibility incorrect: %',received; end if;
  perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
  if public.stock_delivery_overview(d) is not null then raise exception 'Another owner can read brewery stocks'; end if;
  begin
    perform public.record_stock_delivery(d,gen_random_uuid(),dt,lines);
    raise exception 'Another owner could use these empties';
  exception when insufficient_privilege then null; end;
end;
$accept$;
reset role;

do $audit$
declare d uuid:='a7300000-0000-4000-9000-000000000001';
begin
 if (select count(*) from private.stock_delivery_brewery_empties where business_id=d)<>4
   or (select sum(quantity) from private.stock_delivery_brewery_empties where business_id=d)<>4
   or (select sum(quantity) from private.stock_delivery_swapped_empties where business_id=d)<>2
   or (select quantity from public.empty_crate_stock where crate_type_id='e7700000-0000-4000-9000-000000000002')<>1
   or (select quantity from public.empty_crate_stock where crate_type_id='e7700000-0000-4000-9000-000000000003')<>1
   or (select total_bottles from public.stock where product_id='e7700000-0000-4000-9000-000000000011')<>12
   or (select total_bottles from public.stock where product_id='e7700000-0000-4000-9000-000000000012')<>36
   or (select total_bottles from public.stock where product_id='e7700000-0000-4000-9000-000000000013')<>40
   or (select total_bottles from public.stock where product_id='e7700000-0000-4000-9000-000000000014')<>24
   or exists(select from private.pilot_stock_receive_context)
  then raise exception 'Drinks or empties were mixed, written twice, or not audited'; end if;
end;
$audit$;
set constraints all immediate;
-- Separate from accepting returned sets: the agreement can clear five owed
-- crates, but only the two actual complete sets increase inventory.
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
insert into public.customers(id,business_id,name,phone)
 values('e7700000-0000-4000-9000-000000000090','a7300000-0000-4000-9000-000000000001','Test agreement only','08055555090');
alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(business_id,customer_id,crate_type_id,crate_type,quantity)
 values('a7300000-0000-4000-9000-000000000001','e7700000-0000-4000-9000-000000000090',
   'e7700000-0000-4000-9000-000000000001','Demo regular NB',5);
alter table public.crate_obligations enable trigger legacy_scope_business_write;
set local role authenticated;
do $agreement$
declare
 d uuid:='a7300000-0000-4000-9000-000000000001';
 c uuid:='e7700000-0000-4000-9000-000000000090';
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 req uuid:=gen_random_uuid();
 prior jsonb:=public.preview_customer_empty_agreement(d,c);
 got jsonb;
begin
 if prior#>>'{crates,0,quantity}' is distinct from '5' then raise exception 'Bad agreement fixture'; end if;
 got:=public.record_customer_empty_intake_by_agreement(d,c,req,dt,'[{"brewery":"NB","quantity":2}]','[]','[]',prior,
   'The owner accepted two physical sets and waived the remaining balance');
 if got->>'stockPosted' is distinct from 'true' or got#>>'{settledBalance,crates,0,quantity}' is distinct from '5'
   or public.record_customer_empty_intake_by_agreement(d,c,req,dt,'[{"brewery":"NB","quantity":2}]','[]','[]',prior,
      'The owner accepted two physical sets and waived the remaining balance') is distinct from got
   or (public.owner_brewery_surplus_empty_stock(d,false)->'totals'->>'NB') is distinct from '3' then
   raise exception 'Agreement changed the physical count or posted twice'; end if;
end;
$agreement$;
reset role;
rollback;
