-- Disposable prototype only. Not a deployment migration or an activation path.
begin;
create table private.held_bulk_stock_handoff(
 business_id uuid primary key references private.businesses(id),
 actor_id uuid not null references auth.users(id),
 token text not null,
 receipt jsonb not null
);
alter table private.held_bulk_stock_handoff enable row level security;
revoke all on private.held_bulk_stock_handoff from public,anon,authenticated,service_role;

-- Share a launch interlock with the single-SKU rehearsal. Either staged
-- outcome is not a sign-off; it cannot make a depot active.
create or replace function private.guard_goldberg_handoff_activation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='active' and old.status is distinct from new.status
   and (exists(select from private.depot_goldberg_handoffs where business_id=new.id)
        or exists(select from private.held_bulk_stock_handoff where business_id=new.id))
 then raise exception 'The held stock pilot is not authorized for sales' using errcode='42501'; end if;
 return new;
end;
$$;

-- A complete, current and reviewed plan for one exact catalogue SKU set.
-- Do not accept count metadata as physical crate/return evidence.
create function private.read_held_bulk_stock_plan(p_business_id uuid,p_only_on_hand boolean) returns jsonb
language plpgsql volatile set search_path='' as $$
declare s jsonb; d jsonb; p jsonb; r jsonb; lines jsonb; carton_id uuid; carton jsonb; deferred jsonb:='[]';
begin
 s:=public.read_depot_opening_drink_selection(p_business_id);
 d:=public.read_depot_bulk_drink_counts(p_business_id);
 p:=public.read_depot_opening_price_drafts(p_business_id);
 r:=public.read_depot_opening_returns(p_business_id);
 if s->>'revision' is null or p->>'selectionRevision' is distinct from s->>'revision'
  or r->>'legacyNeedsRecount' is distinct from 'false'
  or not coalesce((r->'counts') ?& array['NB','IB','GN'],false)
  or d is null then return null; end if;
 -- A checked zero stays in the reviewed receipt, not the operational
 -- catalogue. Blank, missing or unverified positive counts never qualify.
 if p_only_on_hand then
  select coalesce(jsonb_agg(c->>'catalogueId' order by c->>'catalogueId'),'[]'::jsonb)
    into deferred from jsonb_array_elements(d)c
   where (s->'ids') ? (c->>'catalogueId') and c->>'editRevision' is not null
     and c->>'fullCrates'='0' and c->>'looseBottles'='0';
 end if;
 select jsonb_agg(jsonb_build_object(
  'kind','crate','catalogueId',c->>'catalogueId','version',ref.version,'crateCode',ref.crate_code,
  'bottleSize',ref.bottle_size,'bottleGroup',ref.bottle_group,'exchangeGroup',ref.exchange_group,
  'brewery',type.brewery,'crateLabel',type.label,
  'pack',type.pockets,'full',(c->>'fullCrates')::integer,'loose',(c->>'looseBottles')::integer,
  'total',(c->>'fullCrates')::bigint*type.pockets+(c->>'looseBottles')::bigint,
  'cost',(price->>'cost')::integer,'selling',(price->>'selling')::integer,'looseSelling',(price->>'loose')::integer
 ) order by c->>'catalogueId') into lines
 from jsonb_array_elements(d)c join jsonb_array_elements(p->'rows')price on price->>'id'=c->>'catalogueId'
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
 -- Only the transaction-local carton adapter can approve a carton line.
 -- No implicit classification from a missing crate or a false return flag.
 lines:=coalesce(lines,'[]'::jsonb);
 if to_regprocedure('public.held_stage_carton(uuid,uuid,text)') is not null then
  for carton_id in select value::uuid from jsonb_array_elements_text(s->'ids')
   where not (deferred ? value) and exists(select from private.depot_opening_count_packs x where x.catalogue_id=value::uuid and x.kind='carton_cans')
   order by value
  loop
   execute 'select public.held_stage_carton($1,$2,null)' into carton using p_business_id,carton_id;
   if carton->>'state' is distinct from 'ready' then return null; end if;
   lines:=lines||jsonb_build_array(carton||jsonb_build_object('kind','carton_cans','catalogueId',carton_id));
  end loop;
 end if;
 if jsonb_array_length(lines)=0 or jsonb_array_length(lines)+jsonb_array_length(deferred) is distinct from jsonb_array_length(s->'ids')
  or (select count(distinct value->>'catalogueId') from jsonb_array_elements(lines))<>jsonb_array_length(lines)
 then return null; end if;
 return jsonb_build_object('scope',case when p_only_on_hand then 'on_hand' else 'all_selected' end,
  'deferredCheckedZero',deferred,'selection',s,'counts',d,'prices',p,'returns',r,'lines',lines);
end;
$$;
revoke all on function private.read_held_bulk_stock_plan(uuid,boolean) from public,anon,authenticated,service_role;

create function public.rehearse_depot_bulk_stock(p_business_id uuid,p_token text default null,p_only_on_hand boolean default false) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare plan jsonb; token text; prior private.held_bulk_stock_handoff%rowtype; line jsonb; product uuid; result jsonb:='[]';
 day date:=(now() at time zone 'Africa/Lagos')::date; cost_event jsonb; carton_post jsonb;
 requested_scope text:=case when p_only_on_hand then 'on_hand' else 'all_selected' end;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Depot is not available' using errcode='42501'; end if;
 if p_only_on_hand is null then raise exception 'Choose a stock scope' using errcode='22023'; end if;
 select * into prior from private.held_bulk_stock_handoff where business_id=p_business_id;
 if found then
  if prior.receipt->>'scope'=requested_scope and
   (p_token is null or (p_token=prior.token and prior.actor_id=auth.uid())) then return prior.receipt; end if;
  raise exception 'Stock was already staged' using errcode='22023';
 end if;
 perform 1 from private.depot_goldberg_handoff_gate where enabled and business_id=p_business_id for share;
 if not found then raise exception 'Stock rehearsal is not available' using errcode='42501'; end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Sales must remain off' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if exists(select from public.products where business_id=p_business_id)
  or exists(select from public.crate_types where business_id=p_business_id)
  or exists(select from public.stock where business_id=p_business_id)
  or exists(select from private.business_physical_opening_lines where business_id=p_business_id)
  or exists(select from private.business_opening_owner_reviews where business_id=p_business_id)
 then raise exception 'Existing opening needs reconciliation' using errcode='22023'; end if;
 plan:=private.read_held_bulk_stock_plan(p_business_id,p_only_on_hand);
 if plan is null then return jsonb_build_object('state','blocked','businessId',p_business_id); end if;
 -- Pricing history is effective on the reviewed local date, including across midnight.
 plan:=plan||jsonb_build_object('effectiveOn',day);
 token:=encode(sha256(convert_to(plan::text,'UTF8')),'hex');
 if p_token is null then return jsonb_build_object('state','ready','businessId',p_business_id,'reviewToken',token,'count',jsonb_array_length(plan->'lines'),'scope',requested_scope,
  'deferredCheckedZero',plan->'deferredCheckedZero'); end if;
 if p_token is distinct from token then raise exception 'The reviewed setup changed' using errcode='40001'; end if;
 -- Publish cartons while the selected-draft reader still sees the same
 -- assortment. Registering a returnable through the existing writer changes
 -- that read model; both legs still commit or roll back together.
 for line in select value from jsonb_array_elements(plan->'lines') with ordinality t(value,seq) order by (value->>'kind'='carton_cans') desc,seq loop
  if line->>'kind'='carton_cans' then
   execute 'select public.held_stage_carton($1,$2,$3)' into carton_post
    using p_business_id,(line->>'catalogueId')::uuid,line->>'reviewToken';
   if carton_post->>'state' is distinct from 'posted' or carton_post->>'productId' is null then
    raise exception 'Carton handoff did not post the reviewed line' using errcode='23514';
   end if;
   result:=result||jsonb_build_array((line-'reviewToken')||carton_post);
   continue;
  end if;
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
   cost_event:=public.record_business_buying_cost(p_business_id,gen_random_uuid(),(line->>'catalogueId')::uuid,
    (line->>'cost')::integer,day);
  end if;
  perform public.record_business_physical_opening(p_business_id,gen_random_uuid(),'drink',product::text,
   (line->>'full')::integer,(line->>'loose')::integer,(line->>'pack')::integer,day);
  if (select total_bottles from public.stock where business_id=p_business_id and product_id=product) is distinct from (line->>'total')::integer then
   raise exception 'Posted stock differs from the reviewed count' using errcode='23514'; end if;
  result:=result||jsonb_build_array(line||jsonb_build_object('productId',product,'costEvent',cost_event));
 end loop;
 -- No brewery totals are split, no empties or customer balances posted,
 -- and no owner attestation or sales permission manufactured.
 plan:=plan||jsonb_build_object('state','posted','businessId',p_business_id,'posted',result);
 insert into private.held_bulk_stock_handoff(business_id,actor_id,token,receipt)
  values(p_business_id,auth.uid(),token,plan);
 return plan;
end;
$$;
revoke all on function public.rehearse_depot_bulk_stock(uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rehearse_depot_bulk_stock(uuid,text,boolean) to authenticated;
commit;
