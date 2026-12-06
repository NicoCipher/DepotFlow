-- Candidate: post verified on-hand stock; preserve checked-zero drafts.
-- This standalone candidate deliberately does not enter the auto migration chain.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $source$
begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('private.read_owner_starting_stock_plan(uuid)')) is distinct from 'a013a1ec53c50aa73ddf0c26926623a5'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.owner_starting_stock(uuid,text)')) is distinct from '296aae70f4df7a02d52a488e90deb8f6'
 then raise exception 'Starting stock definition changed; review before releasing'; end if;
end $source$;

-- Keep the general buying-cost gate off. Only an exact posted opening-cost
-- line can use the existing, audited cost writer in the same transaction.
create table private.owner_opening_cost_context (
 tx bigint primary key,
 business_id uuid not null references private.businesses(id),
 actor_id uuid not null references auth.users(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 cost integer not null check (cost>=0),
 effective_on date not null
);
alter table private.owner_opening_cost_context enable row level security;
revoke all on private.owner_opening_cost_context from public,anon,authenticated,service_role;

create function private.matches_owner_opening_cost(uuid,uuid,integer,date)
returns boolean language sql volatile security definer set search_path='' as $cost_context$
 select exists(select from private.owner_opening_cost_context x
  where x.tx=txid_current() and x.actor_id=auth.uid()
   and (x.business_id,x.catalogue_id,x.cost,x.effective_on)=($1,$2,$3,$4))
$cost_context$;
revoke all on function private.matches_owner_opening_cost(uuid,uuid,integer,date)
 from public,anon,authenticated,service_role;

do $scope$
declare src text;
 writer_anchor constant text := $old$  if not found or not exists(
    select 1 from private.legacy_write_scope_gate where enabled is true
  ) then
    raise exception 'Business buying-cost history is not available'$old$;
 trigger_anchor constant text := $old$      select 1 from private.business_cost_history_gate
      where enabled is true
    ) then
      raise exception 'Business buying-cost history is not available'$old$;
begin
 src:=pg_get_functiondef('public.record_business_buying_cost(uuid,uuid,uuid,integer,date)'::regprocedure);
 if (length(src)-length(replace(src,writer_anchor,'')))/length(writer_anchor)<>1 then
   raise exception 'Buying-cost writer definition changed';
 end if;
 execute replace(src,writer_anchor,replace(writer_anchor,'if not found or',
   'if (not found and not private.matches_owner_opening_cost(p_business_id,p_catalogue_product_id,p_cost_price,p_effective_on)) or'));
 src:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 if (length(src)-length(replace(src,trigger_anchor,'')))/length(trigger_anchor)<>1 then
   raise exception 'Buying-cost trigger definition changed';
 end if;
 execute replace(src,trigger_anchor,replace(trigger_anchor,') then',
    ') and not private.matches_owner_opening_cost(new.business_id,new.catalogue_product_id,new.cost_price,new.effective_on) then'));
end $scope$;

create or replace function private.read_owner_starting_stock_plan(p_business_id uuid) returns jsonb
language plpgsql volatile set search_path='' as $$
declare s jsonb; d jsonb; p jsonb; r jsonb; lines jsonb; deferred jsonb;
begin
 s:=public.read_depot_opening_drink_selection(p_business_id);
 d:=public.read_depot_bulk_drink_counts(p_business_id);
 p:=public.read_depot_opening_price_drafts(p_business_id);
 r:=public.read_depot_opening_returns(p_business_id);
 if s->>'revision' is null or p->>'selectionRevision' is distinct from s->>'revision'
  or r->>'legacyNeedsRecount' is distinct from 'false'
  or not coalesce((r->'counts') ?& array['NB','IB','GN'],false)
  or d is null then return null; end if;
 -- A missing count is not a checked zero. Only a persisted, revised
 -- full/loose pair of explicit zeroes may be left out of this opening.
 select coalesce(jsonb_agg(c->>'catalogueId' order by c->>'catalogueId'),'[]')
 into deferred from jsonb_array_elements(d) c
 where (s->'ids') ? (c->>'catalogueId') and c->>'editRevision' is not null
  and c->>'fullCrates'='0' and c->>'looseBottles'='0';
 select jsonb_agg(jsonb_build_object(
  'kind','crate','name',catalogue.name,'catalogueId',c->>'catalogueId','version',ref.version,'crateCode',ref.crate_code,
  'bottleSize',ref.bottle_size,'bottleGroup',ref.bottle_group,'exchangeGroup',ref.exchange_group,
  'brewery',type.brewery,'crateLabel',type.label,
  'pack',type.pockets,'full',(c->>'fullCrates')::integer,'loose',(c->>'looseBottles')::integer,
  'total',(c->>'fullCrates')::bigint*type.pockets+(c->>'looseBottles')::bigint,
  'cost',(price->>'cost')::integer,'selling',(price->>'selling')::integer,'looseSelling',(price->>'loose')::integer
 ) order by c->>'catalogueId') into lines
 from jsonb_array_elements(d)c join jsonb_array_elements(p->'rows')price on price->>'id'=c->>'catalogueId'
 join public.product_catalogue catalogue on catalogue.id=(c->>'catalogueId')::uuid
 join private.crate_reference_drinks ref on ref.catalogue_id=(c->>'catalogueId')::uuid
 join private.crate_reference_types type on type.version=ref.version and type.code=ref.crate_code
 where (s->'ids') ? (c->>'catalogueId') and not (deferred ? (c->>'catalogueId'))
  and ref.version=(select max(version) from private.crate_reference_releases)
  and ref.setup_ready and nullif(btrim(ref.bottle_size),'') is not null
  and nullif(btrim(ref.bottle_group),'') is not null
  and c->>'ready'='true' and c->>'needsMappingReview'='false'
  and c->>'fullCrates' is not null and c->>'looseBottles' is not null
  and type.pockets=(c->>'pockets')::integer
  and price->>'kind'='crate' and price->>'units'=c->>'pockets'
  and price->>'needsReview'='false' and price->>'basisChanged'='false'
  and (price->>'selling')::integer>0
  -- A missing loose price is a crate-only SKU, not an incomplete opening.
  and (price->>'loose' is null or (price->>'loose')::integer>0);
 if lines is null or jsonb_array_length(lines)+jsonb_array_length(deferred) is distinct from jsonb_array_length(s->'ids')
  or (select count(distinct value->>'catalogueId') from jsonb_array_elements(lines))<>jsonb_array_length(lines)
 then return null; end if;
 return jsonb_build_object('selection',s,'counts',d,'prices',p,'returns',r,'lines',lines,'deferredCheckedZero',deferred);
end;
$$;
revoke all on function private.read_owner_starting_stock_plan(uuid) from public,anon,authenticated,service_role;

create or replace function public.owner_starting_stock(p_business_id uuid,p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare plan jsonb; token text; prior private.owner_starting_stock_receipts%rowtype; line jsonb; product uuid; result jsonb:='[]';
 day date:=(now() at time zone 'Africa/Lagos')::date; cost_event jsonb; preview_lines jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Depot is not available' using errcode='42501'; end if;
 if p_token is not null and p_token !~ '^[a-f0-9]{64}$' then raise exception 'Review starting stock again' using errcode='22023'; end if;
 select * into prior from private.owner_starting_stock_receipts where business_id=p_business_id;
 if found then
  if p_token is null or (p_token=prior.token and prior.actor_id=auth.uid()) then return jsonb_build_object('state','posted','businessId',p_business_id,
       'count',jsonb_array_length(prior.receipt->'posted'),'postedAt',prior.receipt->>'postedAt',
       'deferredCount',coalesce(jsonb_array_length(prior.receipt->'deferredCheckedZero'),0)); end if;
  raise exception 'Stock was already staged' using errcode='22023';
 end if;
 -- Only officially provisioned invited depots. Does not publish stock
 -- merely because they can access setup.
 if not private.can_use_invited_depot_setup(p_business_id) then
  raise exception 'Prepared invitation required' using errcode='42501'; end if;
 if not exists(select from private.legacy_write_scope_gate where enabled)
  or not exists(select from private.business_assortment_setup_gate where enabled)
  or not exists(select from private.business_product_stock_count_gate where enabled)
 then return jsonb_build_object('state','unavailable','businessId',p_business_id); end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Sales must remain off' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if exists(select from public.products where business_id=p_business_id)
  or exists(select from public.crate_types where business_id=p_business_id)
  or exists(select from public.stock where business_id=p_business_id)
  or exists(select from private.business_physical_opening_lines where business_id=p_business_id)
  or exists(select from private.business_opening_owner_reviews where business_id=p_business_id)
 then raise exception 'Existing opening needs reconciliation' using errcode='22023'; end if;
 plan:=private.read_owner_starting_stock_plan(p_business_id);
 if plan is null then return jsonb_build_object('state','blocked','businessId',p_business_id); end if;
 -- Pricing history is effective on the reviewed local date, including across midnight.
 plan:=plan||jsonb_build_object('effectiveOn',day);
 token:=encode(sha256(convert_to(jsonb_build_array(p_business_id,auth.uid(),plan)::text,'UTF8')),'hex');
 if p_token is null then
  select jsonb_agg(jsonb_build_object(
    'id',l->>'catalogueId','name',l->>'name','full',l->'full','loose',l->'loose','pack',l->'pack','selling',l->'selling'
  ) order by l->>'name',l->>'catalogueId') into preview_lines from jsonb_array_elements(plan->'lines') l;
  return jsonb_build_object('state','ready','businessId',p_business_id,'reviewToken',token,'count',jsonb_array_length(plan->'lines'),
   'deferredCount',jsonb_array_length(plan->'deferredCheckedZero'),'items',preview_lines);
 end if;
 if p_token is distinct from token then raise exception 'The reviewed setup changed' using errcode='40001'; end if;
 for line in select value from jsonb_array_elements(plan->'lines') loop
  -- The reference is read again by the existing writer. Lock and compare all
  -- physical identity fields, including in-place corrections at the same version.
  perform 1 from private.crate_reference_drinks rd
    join private.crate_reference_types ct on (ct.version,ct.code)=(rd.version,rd.crate_code)
    where rd.version=(line->>'version')::integer and rd.catalogue_id=(line->>'catalogueId')::uuid
    and rd.crate_code=line->>'crateCode' and rd.setup_ready
    and rd.bottle_size=line->>'bottleSize' and rd.bottle_group=line->>'bottleGroup'
    and rd.exchange_group=line->>'exchangeGroup'
    and ct.brewery=line->>'brewery' and ct.label=line->>'crateLabel'
    and ct.pockets=(line->>'pack')::integer for share of rd,ct;
  if not found then raise exception 'Physical reference changed' using errcode='40001'; end if;
  product:=public.add_depot_reference_drink(p_business_id,gen_random_uuid(),(line->>'catalogueId')::uuid,
   (line->>'version')::integer,(line->>'selling')::integer,(line->>'looseSelling')::integer);
  cost_event:=null;
  if line->>'cost' is not null then
   insert into private.owner_opening_cost_context(tx,business_id,actor_id,catalogue_id,cost,effective_on)
    values(txid_current(),p_business_id,auth.uid(),(line->>'catalogueId')::uuid,(line->>'cost')::integer,day);
   cost_event:=public.record_business_buying_cost(p_business_id,gen_random_uuid(),(line->>'catalogueId')::uuid,
    (line->>'cost')::integer,day);
   delete from private.owner_opening_cost_context where tx=txid_current();
  end if;
  perform public.record_business_physical_opening(p_business_id,gen_random_uuid(),'drink',product::text,
   (line->>'full')::integer,(line->>'loose')::integer,(line->>'pack')::integer,day);
  if (select total_bottles from public.stock where business_id=p_business_id and product_id=product) is distinct from (line->>'total')::integer then
   raise exception 'Posted stock differs from the reviewed count' using errcode='23514'; end if;
  result:=result||jsonb_build_array(line||jsonb_build_object('productId',product,'costEvent',cost_event));
 end loop;
 -- No brewery totals are split, no empties or customer balances posted,
 -- and no owner attestation or sales permission manufactured.
 plan:=plan||jsonb_build_object('state','posted','businessId',p_business_id,'posted',result,'postedAt',clock_timestamp());
 insert into private.owner_starting_stock_receipts(business_id,actor_id,token,receipt)
  values(p_business_id,auth.uid(),token,plan);
 return jsonb_build_object('state','posted','businessId',p_business_id,
  'count',jsonb_array_length(result),'postedAt',plan->>'postedAt',
  'deferredCount',jsonb_array_length(plan->'deferredCheckedZero'));
end;
$$;
revoke all on function public.owner_starting_stock(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.owner_starting_stock(uuid,text) to authenticated;
commit;
