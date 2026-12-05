-- Owner-only onboarding prices. No posted stock, product or sale prices.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_price_drafts (
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 pack_kind text not null check(pack_kind in ('crate','carton_cans','pack_bottles')),
 units integer not null check(units between 1 and 120),
 cost integer check(cost>=0),
 selling integer not null check(selling>=50 and selling % 50=0),
 loose_selling integer check(loose_selling>=50 and loose_selling % 50=0),
 revision uuid not null default gen_random_uuid(),
 saved_by uuid not null references auth.users(id),
 saved_at timestamptz not null default clock_timestamp(),
 primary key(business_id,catalogue_id)
);
alter table private.depot_opening_price_drafts enable row level security;
revoke all on private.depot_opening_price_drafts from public,anon,authenticated,service_role;

create function public.read_depot_opening_price_drafts(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $read$
declare selection jsonb; return_snapshot jsonb; drinks jsonb;
begin
 selection:=public.read_depot_opening_drink_selection(p_business_id);
 if selection is null or selection->>'revision' is null then return null; end if;
 return_snapshot:=public.read_depot_opening_returns(p_business_id);
 if return_snapshot is null or not ((return_snapshot->'counts') ?& array['NB','IB','GN']) then return null; end if;
 drinks:=public.read_depot_bulk_drink_counts(p_business_id);
 if drinks is null or exists(
  select 1 from jsonb_array_elements_text(selection->'ids') as i(id)
  where not exists(select 1 from jsonb_array_elements(drinks) d
    where d->>'catalogueId'=i.id and d->>'looseBottles' is not null)
 ) then return null; end if;
 return jsonb_build_object('selectionRevision',selection->>'revision','rows',(
  select jsonb_agg(jsonb_build_object(
   'id',p.id,'name',p.name,'units',(d->>'pockets')::integer,
   'kind',case when d->>'pockets' is null then null else coalesce(d->>'countPackKind','crate') end,
   'needsReview',coalesce((d->>'needsMappingReview')::boolean,false),
   'revision',a.revision,'cost',a.cost,'selling',a.selling,'loose',a.loose_selling,
   'basisChanged',a.revision is not null and (a.units is distinct from (d->>'pockets')::integer
     or a.pack_kind is distinct from coalesce(d->>'countPackKind','crate'))
  ) order by p.name,p.id)
  from jsonb_array_elements(drinks) d
  join public.product_catalogue p on p.id=(d->>'catalogueId')::uuid
  left join private.depot_opening_price_drafts a on a.business_id=p_business_id and a.catalogue_id=p.id
  where (selection->'ids') ? p.id::text
 ));
end;
$read$;
revoke all on function public.read_depot_opening_price_drafts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_opening_price_drafts(uuid) to authenticated;

create function public.save_depot_opening_price_drafts(
 p_business_id uuid,p_selection_revision uuid,p_lines jsonb
) returns jsonb language plpgsql volatile security definer set search_path=''
as $save$
declare plan jsonb; item jsonb; line jsonb; id uuid; a_cost integer; a_selling integer; a_loose integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
 and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Opening price drafts not available' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 plan:=public.read_depot_opening_price_drafts(p_business_id);
 if plan is null then raise exception 'Finish opening counts before prices' using errcode='42501'; end if;
 if (plan->>'selectionRevision')::uuid is distinct from p_selection_revision
 then raise exception 'Drink choices changed' using errcode='40001'; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or octet_length(p_lines::text)>120000
 then raise exception 'Invalid price lines' using errcode='22023'; end if;
 if jsonb_array_length(p_lines) not between 1 and 250
 or exists(select 1 from jsonb_array_elements(p_lines) x group by x->>'id' having count(*)>1)
 then raise exception 'Invalid or repeated price lines' using errcode='22023'; end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  if coalesce(line->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   or (line->>'revision' is not null and line->>'revision' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
   or coalesce(line->>'units','') !~ '^[0-9]{1,3}$'
   or jsonb_typeof(line->'selling') is distinct from 'number'
   or coalesce(line->>'selling','') !~ '^[0-9]{1,10}$'
   or (line->>'cost' is not null and (jsonb_typeof(line->'cost')<>'number' or line->>'cost' !~ '^[0-9]{1,10}$'))
   or (line->>'loose' is not null and (jsonb_typeof(line->'loose')<>'number' or line->>'loose' !~ '^[0-9]{1,10}$'))
  then raise exception 'Invalid price line' using errcode='22023'; end if;
  id:=(line->>'id')::uuid;
  select x into item from jsonb_array_elements(plan->'rows') x where x->>'id'=id::text;
  if item is null or item->>'units' is null or item->>'kind' is null or (item->>'needsReview')::boolean
  then raise exception 'Verified pack required' using errcode='22023'; end if;
  if item->>'revision' is distinct from line->>'revision' or (item->>'units')::integer is distinct from (line->>'units')::integer
  or item->>'kind' is distinct from line->>'kind' then raise exception 'Price draft or pack changed' using errcode='40001'; end if;
  a_cost:=(line->>'cost')::integer; a_selling:=(line->>'selling')::integer; a_loose:=(line->>'loose')::integer;
  if a_selling<50 or a_selling % 50<>0 or a_cost<0 or (a_loose is not null and (a_loose<50 or a_loose % 50<>0))
  then raise exception 'Selling prices must be in ₦50 steps' using errcode='22023'; end if;
  insert into private.depot_opening_price_drafts(business_id,catalogue_id,pack_kind,units,cost,selling,loose_selling,saved_by)
  values(p_business_id,id,item->>'kind',(item->>'units')::integer,a_cost,a_selling,a_loose,auth.uid())
  on conflict(business_id,catalogue_id) do update set pack_kind=excluded.pack_kind,units=excluded.units,
   cost=excluded.cost,selling=excluded.selling,loose_selling=excluded.loose_selling,
   revision=gen_random_uuid(),saved_by=excluded.saved_by,saved_at=clock_timestamp();
 end loop;
 return public.read_depot_opening_price_drafts(p_business_id);
end;
$save$;
revoke all on function public.save_depot_opening_price_drafts(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_depot_opening_price_drafts(uuid,uuid,jsonb) to authenticated;
commit;
