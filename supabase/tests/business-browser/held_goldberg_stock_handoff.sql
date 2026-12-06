-- Held pilot: reuse the exact stock writers. No depot is opted in by this migration.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_goldberg_handoff_gate (
 singleton boolean primary key default true check(singleton),
 business_id uuid references private.businesses(id),
 enabled boolean not null default false check(not enabled or business_id is not null)
);
insert into private.depot_goldberg_handoff_gate default values;

create table private.depot_goldberg_handoffs (
 business_id uuid primary key references private.businesses(id),
 actor_id uuid not null references auth.users(id),
 review_token text not null,
 product_id uuid not null references public.products(id),
 snapshot jsonb not null,
 posted_at timestamptz not null default clock_timestamp()
);
alter table private.depot_goldberg_handoff_gate enable row level security;
alter table private.depot_goldberg_handoffs enable row level security;
revoke all on private.depot_goldberg_handoff_gate,private.depot_goldberg_handoffs from public,anon,authenticated,service_role;

-- The caller must already have matched the exact owner and scoped pilot gate.
-- Read current corrected counts and prices using the existing guarded readers.
create function private.goldberg_handoff_snapshot(p_business_id uuid) returns jsonb
language plpgsql volatile set search_path='' as $$
declare s jsonb; counts jsonb; prices jsonb; returns jsonb; d jsonb; p jsonb; mapped record; exact_reference jsonb;
begin
 select * into strict mapped from private.preprice_goldberg_reference();
 select jsonb_build_object('bottleSize',rd.bottle_size,'bottleGroup',rd.bottle_group,'exchangeGroup',rd.exchange_group,
   'brewery',ct.brewery,'crateLabel',ct.label)
   into strict exact_reference from private.crate_reference_drinks rd
    join private.crate_reference_types ct on (ct.version,ct.code)=(rd.version,rd.crate_code)
    where rd.version=mapped.version and rd.catalogue_id=mapped.catalogue_id and rd.setup_ready;
 s:=public.read_depot_opening_drink_selection(p_business_id);
 counts:=public.read_depot_bulk_drink_counts(p_business_id);
 prices:=public.read_depot_opening_price_drafts(p_business_id);
 returns:=public.read_depot_opening_returns(p_business_id);
 if s->>'revision' is null or not coalesce((s->'ids') ? mapped.catalogue_id::text,false)
    or prices->>'selectionRevision' is distinct from s->>'revision'
    or not coalesce((returns->'counts') ?& array['NB','IB','GN'],false)
    or returns->>'legacyNeedsRecount' is distinct from 'false'
    or exists(
     select from jsonb_array_elements_text(s->'ids') as wanted(id)
     where not exists(
      select from jsonb_array_elements(counts) c join jsonb_array_elements(prices->'rows') a
       on c->>'catalogueId'=a->>'id'
      where a->>'id'=wanted.id and c->>'ready'='true' and c->>'needsMappingReview'='false'
       and c->>'fullCrates' is not null and c->>'looseBottles' is not null
       and a->>'units'=c->>'pockets' and a->>'kind'=coalesce(c->>'countPackKind','crate')
       and a->>'needsReview'='false' and a->>'basisChanged'='false' and a->>'selling' is not null
     )) then return null; end if;
 select value into d from jsonb_array_elements(counts) where value->>'catalogueId'=mapped.catalogue_id::text;
 select value into p from jsonb_array_elements(prices->'rows') where value->>'id'=mapped.catalogue_id::text;
 if d->>'ready' is distinct from 'true' or d->>'needsMappingReview' is distinct from 'false'
    or (d->>'pockets')::integer is distinct from mapped.pockets
    or d->>'fullCrates' is null or d->>'looseBottles' is null
    or (d->>'fullCrates')::bigint*mapped.pockets+(d->>'looseBottles')::bigint not between 1 and 2147483647
    or p->>'needsReview' is distinct from 'false' or p->>'basisChanged' is distinct from 'false'
    or p->>'kind' is distinct from 'crate' or (p->>'units')::integer is distinct from mapped.pockets
    or coalesce((p->>'selling')::integer,0)<=0 or coalesce((p->>'loose')::integer,0)<=0
    then return null; end if;
 return jsonb_build_object('selection',s,'counts',counts,'prices',prices,'returns',returns,
  'goldbergCount',d,'goldbergPrice',p,'referenceVersion',mapped.version,'crateCode',mapped.crate_code,'exactReference',exact_reference);
exception when no_data_found or too_many_rows then
 return null;
end;
$$;
revoke all on function private.goldberg_handoff_snapshot(uuid) from public,anon,authenticated,service_role;

create function public.read_depot_goldberg_handoff(p_business_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare r private.depot_goldberg_handoffs%rowtype; s jsonb;
begin
 if not private.owns_new_business(p_business_id) then return null; end if;
 select * into r from private.depot_goldberg_handoffs where business_id=p_business_id;
 if found then
  return jsonb_build_object('state','posted','businessId',p_business_id,'productId',r.product_id,'snapshot',r.snapshot);
 end if;
 if not exists(select from private.depot_goldberg_handoff_gate where enabled and business_id=p_business_id)
    or not exists(select from private.business_sales_gate where singleton and not enabled)
    or not exists(select from private.businesses where id=p_business_id and status='setup' and legacy_singleton is null)
    or exists(select from public.stock where business_id=p_business_id)
    or exists(select from private.business_physical_opening_lines where business_id=p_business_id)
    or exists(select from private.business_opening_owner_reviews where business_id=p_business_id)
    then return null; end if;
 s:=private.goldberg_handoff_snapshot(p_business_id);
 if s is null then return null; end if;
 return jsonb_build_object('state','ready','businessId',p_business_id,'reviewToken',encode(sha256(convert_to(s::text,'UTF8')),'hex'));
end;
$$;
revoke all on function public.read_depot_goldberg_handoff(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_goldberg_handoff(uuid) to authenticated;

create function public.post_depot_goldberg_handoff(p_business_id uuid,p_review_token text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare r private.depot_goldberg_handoffs%rowtype; s jsonb; d jsonb; p jsonb; product uuid; expected bigint;
begin
 if coalesce(p_review_token,'') !~ '^[0-9a-f]{64}$' then raise exception 'Reopen setup before posting' using errcode='22023'; end if;
 -- Follow the existing membership/business → feature locks → assortment lock order.
 -- The exclusive depot row lock also keeps the source snapshot stable against existing draft writes.
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Depot is not available' using errcode='42501'; end if;
 select * into r from private.depot_goldberg_handoffs where business_id=p_business_id;
 if found then
  if r.actor_id=auth.uid() and r.review_token=p_review_token then
   return jsonb_build_object('state','posted','businessId',p_business_id,'productId',r.product_id);
  end if;
  raise exception 'Starting stock was already staged; review the saved result' using errcode='22023';
 end if;
 perform 1 from private.depot_goldberg_handoff_gate where enabled and business_id=p_business_id for share;
 if not found then raise exception 'Stock handoff is not enabled for this depot' using errcode='42501'; end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Keep sales off during the stock handoff' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if exists(select from public.products where business_id=p_business_id)
    or exists(select from public.crate_types where business_id=p_business_id)
    or exists(select from public.stock where business_id=p_business_id)
    or exists(select from private.business_physical_opening_lines where business_id=p_business_id)
    or exists(select from private.business_opening_owner_reviews where business_id=p_business_id)
 then raise exception 'Existing stock or review needs reconciliation' using errcode='22023'; end if;
 s:=private.goldberg_handoff_snapshot(p_business_id);
 if s is null or encode(sha256(convert_to(s::text,'UTF8')),'hex') is distinct from p_review_token then
   raise exception 'Saved setup changed; refresh before posting starting stock' using errcode='40001'; end if;
 d:=s->'goldbergCount'; p:=s->'goldbergPrice';
 perform 1 from private.crate_reference_drinks rd
   join private.crate_reference_types ct on (ct.version,ct.code)=(rd.version,rd.crate_code)
   where rd.version=(s->>'referenceVersion')::integer and rd.catalogue_id=(d->>'catalogueId')::uuid
   and rd.crate_code=s->>'crateCode' and rd.setup_ready
   and rd.bottle_size=s#>>'{exactReference,bottleSize}' and rd.bottle_group=s#>>'{exactReference,bottleGroup}'
   and rd.exchange_group=s#>>'{exactReference,exchangeGroup}'
   and ct.brewery=s#>>'{exactReference,brewery}' and ct.label=s#>>'{exactReference,crateLabel}'
   and ct.pockets=(d->>'pockets')::integer for share of rd,ct;
 if not found then raise exception 'Physical reference changed' using errcode='40001'; end if;
 product:=public.add_depot_reference_drink(p_business_id,gen_random_uuid(),(d->>'catalogueId')::uuid,
   (s->>'referenceVersion')::integer,(p->>'selling')::integer,(p->>'loose')::integer);
 perform public.record_business_physical_opening(p_business_id,gen_random_uuid(),'drink',product::text,
   (d->>'fullCrates')::integer,(d->>'looseBottles')::integer,(d->>'pockets')::integer,(now() at time zone 'Africa/Lagos')::date);
 expected:=(d->>'fullCrates')::bigint*(d->>'pockets')::bigint+(d->>'looseBottles')::bigint;
 if (select total_bottles from public.stock where business_id=p_business_id and product_id=product) is distinct from expected then
   raise exception 'Starting stock did not match the saved count' using errcode='23514'; end if;
 insert into private.depot_goldberg_handoffs(business_id,actor_id,review_token,product_id,snapshot)
  values(p_business_id,auth.uid(),p_review_token,product,s);
 return jsonb_build_object('state','posted','businessId',p_business_id,'productId',product);
end;
$$;
revoke all on function public.post_depot_goldberg_handoff(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.post_depot_goldberg_handoff(uuid,text) to authenticated;

-- A held single-SKU import is not an opening approval, even if other gates change.
create function private.guard_goldberg_handoff_activation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='active' and old.status is distinct from new.status
   and exists(select from private.depot_goldberg_handoffs where business_id=new.id) then
  raise exception 'The held stock pilot is not authorized for sales' using errcode='42501';
 end if;
 return new;
end;
$$;
revoke all on function private.guard_goldberg_handoff_activation() from public,anon,authenticated,service_role;
create trigger guard_goldberg_handoff_activation before update of status on private.businesses
for each row execute function private.guard_goldberg_handoff_activation();
commit;
