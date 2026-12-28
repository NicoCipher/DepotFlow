-- Disposable rehearsal after the existing mixed and Guinness purchase fixtures.
-- Every candidate definition, test product, receipt and stock movement rolls back.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
create function pg_temp.tiger_replace(src text, anchor text, replacement text)
returns text language plpgsql set search_path='' as $splice$
begin
 if (length(src)-length(replace(src,anchor,'')))<>length(anchor) then
   raise exception 'Tiger rehearsal needs review of the changed purchase contract: %',left(anchor,80);
 end if;
 return replace(src,anchor,replacement);
end
$splice$;

do $install$
declare s text;
begin
 s:=pg_get_functiondef('private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure);
 s:=pg_temp.tiger_replace(s,$a$
$function$$a$,$b$
 union all
 select sku.name,20,'NB',link.crate_type_id,'tiger-radler20'
 from public.product_catalogue sku
 join private.depot_opening_count_packs pack on pack.catalogue_id=sku.id and pack.kind='crate' and pack.units=20
 join private.depot_opening_count_options() opt on opt.catalogue_id=sku.id
   and opt.count_pack_kind='crate' and opt.pockets=20 and opt.version is null and opt.crate_code is null
 join private.depot_crate_reference_links link on link.business_id=p_depot and link.crate_code='nb-radler20'
 join private.crate_reference_types ref on (ref.version,ref.code)=(link.version,link.crate_code)
 join public.crate_types ct on (ct.business_id,ct.id)=(link.business_id,link.crate_type_id)
 where sku.id=p_catalogue and sku.name='Tiger' and sku.manufacturer='NB'
   and not exists(select from public.product_catalogue twin where twin.name='Tiger'
     and twin.manufacturer='NB' and twin.id<>sku.id)
   and ref.brewery='NB' and ref.pockets=20 and not ct.is_legacy
   and ct.variant='nb-radler20' and ct.pocket_count=20 and ct.empty_family='NB'
   and (select count(*) from private.depot_crate_reference_links l
     where l.business_id=p_depot and l.crate_code='nb-radler20')=1
   and exists(select from private.crate_reference_drinks dr
     join public.product_catalogue radler on radler.id=dr.catalogue_id
     where (dr.version,dr.crate_code)=(link.version,link.crate_code)
       and radler.name='Radler' and dr.receive_ready)
$function$$b$);
 execute s;
 s:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 s:=pg_temp.tiger_replace(s,$a$'plannedCrateId',r.crate_id,$a$,$b$'plannedCrateId',r.crate_id,
   'plannedTigerNb',case when r.bootstrap_code='tiger-radler20' and r.crate_id is not null then
     jsonb_build_object('catalogueId',p.id,'crateId',r.crate_id,
       'sets',coalesce((private.available_brewery_return_sets(p_business_id)->>'NB')::integer,0)) end,$b$);
 execute s;
 s:=pg_get_functiondef('private.record_mixed_stock_purchase(uuid,uuid,date,jsonb)'::regprocedure);
 s:=pg_temp.tiger_replace(s,
   $a$not private.big_ice_guinness_complete_set_allowed(p_business_id,(j->>'catalogue_id')::uuid,(j->>'crate_type_id')::uuid)$a$,
   $b$not (private.big_ice_guinness_complete_set_allowed(p_business_id,(j->>'catalogue_id')::uuid,(j->>'crate_type_id')::uuid)
           or exists(select from private.first_catalogue_purchase_identity(p_business_id,(j->>'catalogue_id')::uuid) verified
             where verified.bootstrap_code='tiger-radler20' and verified.crate_id=(j->>'crate_type_id')::uuid))$b$);
 execute s;
 s:=pg_get_functiondef('private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure);
 s:=pg_temp.tiger_replace(s,
   $a$private.big_ice_guinness_complete_set_allowed(p_business_id,p.catalogue_product_id,p_crate_type_id)$a$,
   $b$(private.big_ice_guinness_complete_set_allowed(p_business_id,p.catalogue_product_id,p_crate_type_id)
      or (p.bottle_type='Tiger' and p.bottles_per_crate=20
        and exists(select from private.first_catalogue_purchase_identity(p_business_id,p.catalogue_product_id) verified
          where verified.bootstrap_code='tiger-radler20' and verified.crate_id=p_crate_type_id)))$b$);
 execute s;
end
$install$;

-- Seed a labelled, unlinked same-size crate first. Only the exact reference
-- link, not this label or capacity, can make the purchase available.
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e2258000-0000-4000-9000-000000000393','a7300000-0000-4000-9000-000000000001','Star Radler crate','NB',20,'nb-radler20',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
do $unlinked$
begin
 if exists(select from private.first_catalogue_purchase_identity('a7300000-0000-4000-9000-000000000001',
   (select id from public.product_catalogue where name='Tiger'))) then raise exception 'Unlinked crate admitted'; end if;
end $unlinked$;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001','e2258000-0000-4000-9000-000000000393',max(version),'nb-radler20'
from private.crate_reference_releases;
select set_config('test.tiger_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
select set_config('test.tiger_other',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.tiger_owner'),true);
create function pg_temp.tiger_test_attempt(d uuid,r uuid,dt date,l jsonb) returns jsonb
language plpgsql as $test_attempt$
declare a jsonb;
begin
  a:=public.stock_delivery_attempt(d,r,dt,l);
  if a is null then raise exception 'No verified receipt journal' using errcode='42501'; end if;
  if not (a->>'matches')::boolean then raise exception 'Changed purchase attempt' using errcode='22023'; end if;
  return public.commit_stock_delivery_attempt(d,r);
end
$test_attempt$;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 shared constant uuid:='e2258000-0000-4000-9000-000000000393';
 tiger uuid:=(select id from public.product_catalogue where name='Tiger');
 medium uuid:=(select id from public.product_catalogue where name='Medium Heineken');
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 req uuid:=gen_random_uuid();
 again uuid:=gen_random_uuid();
 p public.products%rowtype;
 q public.products%rowtype;
 a jsonb; b jsonb; opts jsonb; r jsonb; previous_attempt jsonb;
 pool integer:=(public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer;
 crates_before integer:=(select count(*) from public.crate_types where business_id=d);
begin
 previous_attempt:=public.stock_delivery_attempt(d);
 if previous_attempt is not null then
   if jsonb_typeof(previous_attempt->'receipt') is distinct from 'object'
      or not public.dismiss_stock_delivery_attempt(d,(previous_attempt->>'requestId')::uuid,true) then
     raise exception 'Prior test purchase still pending';
   end if;
 end if;
 select * into strict p from public.products where business_id=d and catalogue_product_id=medium;
 select row into strict opts from jsonb_array_elements(public.first_catalogue_purchase_options(d)) row where row->>'id'=tiger::text;
 if pool is null or pool<2 or opts#>>'{plannedTigerNb,crateId}' is distinct from shared::text
   or opts#>>'{plannedTigerNb,catalogueId}' is distinct from tiger::text
   or (opts#>>'{plannedTigerNb,sets}')::integer is distinct from pool
   or exists(select from jsonb_array_elements(public.first_catalogue_purchase_options(d)) row
     where row->'plannedTigerNb'->>'crateId' is not null and row->>'id'<>tiger::text)
 then raise exception 'Missing or ambiguous Tiger option'; end if;
 a:=jsonb_build_object('product_id',opts->>'plannedProductId','crate_type_id',shared,'expects_empties',true,
   'expected_stock',0,'catalogue_id',tiger,'crates',1,'cost_per_crate',15500,'bottles_per_crate',20,
   'full_crates_out',1,'expected_empties',0,'brewery_returns_out',1,'expected_brewery_returns',pool);
 b:=jsonb_build_object('product_id',p.id,'crates',1,'full_crates_out',0,'cost_per_crate',18500,
   'expected_stock',40,'expected_empties',0,'bottles_per_crate',20,'crate_type_id',p.crate_type_id,'expects_empties',true);
 perform set_config('request.jwt.claim.sub',current_setting('test.tiger_other'),true);
 begin
  perform pg_temp.tiger_test_attempt(d,req,dt,jsonb_build_array(a,b));
  raise exception 'Foreign purchase succeeded';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.tiger_owner'),true);
 begin
  perform pg_temp.tiger_test_attempt(d,req,dt,jsonb_build_array(a||jsonb_build_object('crate_type_id',p.crate_type_id),b));
  raise exception 'Medium Heineken crate accepted for Tiger';
 exception when invalid_parameter_value then null; end;
 begin
  perform pg_temp.tiger_test_attempt(d,req,dt,jsonb_build_array(a||jsonb_build_object('expected_brewery_returns',pool+1),b));
  raise exception 'Stale NB pool accepted';
 exception when invalid_parameter_value then
  if sqlerrm not like '%Returned crate counts changed%' then raise; end if;
 end;
 if exists(select from public.products where business_id=d and catalogue_product_id=tiger)
 then raise exception 'Rejected purchase created stock'; end if;
 r:=pg_temp.tiger_test_attempt(d,req,dt,jsonb_build_array(a,b));
 select * into strict q from public.products where business_id=d and catalogue_product_id=tiger;
 if r->>'total' is distinct from '34000' or jsonb_array_length(r->'lines')<>2
   or q.crate_type_id is distinct from shared or q.bottle_type is distinct from 'Tiger' or q.is_active
   or (select total_bottles from public.stock where business_id=d and product_id=q.id) is distinct from 20
   or (select total_bottles from public.stock where business_id=d and product_id=p.id) is distinct from 60
   or not r->'lines' @> jsonb_build_array(jsonb_build_object('name','Tiger','fullCratesOut',1,'breweryReturnsOut',1,'brewery','NB'))
   or public.commit_stock_delivery_attempt(d,req) is distinct from r
   or (public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer is distinct from pool-1
 then raise exception 'Wrong mixed purchase or receipt replay: %',r; end if;
 a:=(a-'catalogue_id')||jsonb_build_object('product_id',q.id,'expected_stock',20,'expected_brewery_returns',pool-1);
 r:=public.record_stock_delivery(d,again,dt,jsonb_build_array(a));
 if public.record_stock_delivery(d,again,dt,jsonb_build_array(a)) is distinct from r
   or (select total_bottles from public.stock where business_id=d and product_id=q.id) is distinct from 40
   or (public.stock_delivery_overview(d)#>>'{returnedCrateStock,NB}')::integer is distinct from pool-2
   or (select count(*) from public.crate_types where business_id=d)<>crates_before
   or not exists(select from public.crate_types where id=shared and name='Star Radler crate')
 then raise exception 'Repeat changed shared crate identity, receipt or stock'; end if;
end
$test$;
rollback;
