-- First guided count: exact regular Goldberg on a clean setup depot only.
-- No production records or rollout gate settings change on installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_preprice_gate (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
insert into private.depot_preprice_gate(singleton) values(true);
alter table private.depot_preprice_gate enable row level security;
revoke all on private.depot_preprice_gate from public,anon,authenticated,service_role;

create table private.depot_preprice_opening (
 business_id uuid primary key references private.businesses(id),
 catalogue_id uuid not null,
 reference_version integer not null,
 crate_code text not null,
 pockets integer not null check (pockets between 1 and 120),
 actor_id uuid not null references auth.users(id),
 full_crates integer not null check (full_crates>=0),
 loose_bottles integer not null check (loose_bottles>=0),
 drink_date date not null,
 empty_crates integer check (empty_crates>=0),
 empty_bottles integer check (empty_bottles>=0),
 empties_date date,
 drink_request uuid not null default gen_random_uuid(),
 crate_request uuid not null default gen_random_uuid(),
 bottle_request uuid not null default gen_random_uuid(),
 price_request uuid not null default gen_random_uuid(),
 product_id uuid,
 full_price integer,
 bottle_price integer,
 foreign key (reference_version,catalogue_id)
   references private.crate_reference_drinks(version,catalogue_id),
 foreign key (reference_version,crate_code)
   references private.crate_reference_types(version,code),
 foreign key (business_id,product_id) references public.products(business_id,id),
 check (full_crates::bigint*pockets+loose_bottles<=2147483647),
 check ((empty_crates is null)=(empty_bottles is null) and
        (empty_crates is null)=(empties_date is null)),
 check ((product_id is null)=(full_price is null))
);
alter table private.depot_preprice_opening enable row level security;
revoke all on private.depot_preprice_opening from public,anon,authenticated,service_role;

-- Limit the first path to the independently corroborated exact SKU. Do not
-- silently expand to other ready mappings or adopt existing local records.
create function private.preprice_goldberg_reference()
returns table (version integer,catalogue_id uuid,crate_code text,pockets integer)
language sql stable set search_path=''
as $map$
 select d.version,d.catalogue_id,d.crate_code,c.pockets
 from private.crate_reference_drinks d
 join private.crate_reference_types c on (c.version,c.code)=(d.version,d.crate_code)
 join public.product_catalogue p on p.id=d.catalogue_id
 where d.version=(select max(v.version) from private.crate_reference_releases v)
   and d.setup_ready and p.name='Goldberg' and p.manufacturer='NB'
   and c.code='nb12' and c.pockets=12 and c.brewery='NB'
   and d.bottle_size='60 cl'
$map$;
revoke all on function private.preprice_goldberg_reference() from public,anon,authenticated,service_role;

create function public.read_depot_preprice_opening(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $read$
declare o private.depot_preprice_opening%rowtype; r record;
begin
 if not private.owns_new_business(p_business_id) or not exists(
   select 1 from private.businesses where id=p_business_id and status='setup') then
  return null;
 end if;
 if not exists(select 1 from private.depot_preprice_gate where enabled)
    or not exists(select 1 from private.business_physical_opening_gate where enabled)
    or not exists(select 1 from private.business_assortment_setup_gate where enabled)
    or not exists(select 1 from private.legacy_write_scope_gate where enabled)
    or not exists(select 1 from private.business_product_stock_count_gate where enabled)
    or not exists(select 1 from private.business_crate_count_gate where enabled)
    or not exists(select 1 from private.business_bottle_count_gate where enabled) then
  return null;
 end if;
 select * into o from private.depot_preprice_opening where business_id=p_business_id;
 select * into r from private.preprice_goldberg_reference();
 if o.business_id is null then
  if r.catalogue_id is null or exists(
    select 1 from public.products where business_id=p_business_id
    union all select 1 from public.crate_types where business_id=p_business_id
  ) then return null; end if;
  return jsonb_build_object('catalogueId',r.catalogue_id,'pockets',r.pockets,'step','drink');
 end if;
 if o.product_id is not null then return null; end if;
 return jsonb_build_object('catalogueId',o.catalogue_id,'pockets',o.pockets,
  'step',case when (o.reference_version,o.catalogue_id,o.crate_code,o.pockets)
    is distinct from (r.version,r.catalogue_id,r.crate_code,r.pockets) then 'packaging'
    when o.empty_crates is null then 'empties' else 'price' end,
  'fullCrates',o.full_crates,'looseBottles',o.loose_bottles,
  'emptyCrates',o.empty_crates,'emptyBottles',o.empty_bottles);
end;
$read$;
revoke all on function public.read_depot_preprice_opening(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_preprice_opening(uuid) to authenticated;

-- Retain one trusted entry for managed pricing. The older public workbench
-- does not call this exact reference writer; only finalizing below may use it.
revoke execute on function public.add_depot_reference_drink(uuid,uuid,uuid,integer,integer,integer)
 from authenticated;

create function public.save_depot_preprice_opening(
 p_business_id uuid,p_catalogue_id uuid,p_step text,p_first integer,p_second integer
) returns jsonb language plpgsql volatile security definer set search_path=''
as $save$
declare o private.depot_preprice_opening%rowtype; r record; prod uuid; crate uuid; day date;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.status='setup' and b.legacy_singleton is null
    and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
  for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_preprice_gate where enabled for share;
 if not found then raise exception 'Guided count is not available' using errcode='42501'; end if;

 -- Same business/assortment lock as the existing trusted price writer.
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select * into o from private.depot_preprice_opening where business_id=p_business_id for update;
 if o.product_id is not null then
  if p_step='price' and p_catalogue_id=o.catalogue_id and p_first=o.full_price
     and p_second is not distinct from o.bottle_price then
    return jsonb_build_object('step','done');
  end if;
  raise exception 'This opening was already completed' using errcode='22023';
 end if;
 if public.read_depot_preprice_opening(p_business_id) is null then
   raise exception 'Opening setup not available' using errcode='42501';
 end if;

 select * into r from private.preprice_goldberg_reference();
 if r.catalogue_id is null or p_catalogue_id is distinct from r.catalogue_id
    or (o.business_id is not null and
    (o.reference_version,o.catalogue_id,o.crate_code,o.pockets) is distinct from
    (r.version,r.catalogue_id,r.crate_code,r.pockets)) then
   raise exception 'The original packaging must be verified again' using errcode='22023';
 end if;
 day:=(now() at time zone 'Africa/Lagos')::date;
 if p_step='drink' and p_first>=0 and p_second>=0
    and p_first::bigint*r.pockets+p_second<=2147483647 then
   if o.business_id is null then
    insert into private.depot_preprice_opening(business_id,catalogue_id,reference_version,
      crate_code,pockets,actor_id,full_crates,loose_bottles,drink_date)
     values(p_business_id,r.catalogue_id,r.version,r.crate_code,r.pockets,auth.uid(),p_first,p_second,day);
   elsif (p_first,p_second) is distinct from (o.full_crates,o.loose_bottles) then
    raise exception 'An opening drink count is already saved; do not overwrite it' using errcode='22023';
   end if;
 elsif p_step='empties' and o.business_id is not null and p_first>=0 and p_second>=0 then
   if o.empty_crates is null then
    update private.depot_preprice_opening set
      empty_crates=p_first,empty_bottles=p_second,empties_date=day where business_id=p_business_id;
   elsif (p_first,p_second) is distinct from (o.empty_crates,o.empty_bottles) then
    raise exception 'An opening empties count is already saved; do not overwrite it' using errcode='22023';
   end if;
 elsif p_step='price' and o.empty_crates is not null then
   -- Reject an ambiguous existing crate or product. Never add to or overwrite
   -- current stock. A concurrent old writer collides with this same lock.
   if exists(select 1 from public.products where business_id=p_business_id
     union all select 1 from public.crate_types where business_id=p_business_id) then
     raise exception 'Existing packaging needs reconciliation' using errcode='22023';
   end if;
   prod:=public.add_depot_reference_drink(p_business_id,o.price_request,
     o.catalogue_id,o.reference_version,p_first,p_second);
   select crate_type_id into strict crate from public.products where business_id=p_business_id and id=prod;
   perform public.record_business_physical_opening(p_business_id,o.drink_request,'drink',prod::text,
     o.full_crates,o.loose_bottles,o.pockets,o.drink_date);
   perform public.record_business_physical_opening(p_business_id,o.crate_request,'crate',crate::text,
     o.empty_crates,0,0,o.empties_date);
   perform public.record_business_physical_opening(p_business_id,o.bottle_request,'bottle','Goldberg',
     o.empty_bottles,0,0,o.empties_date);
   update private.depot_preprice_opening set
     product_id=prod,full_price=p_first,bottle_price=p_second where business_id=p_business_id;
   return jsonb_build_object('step','done');
 else
  raise exception 'Check the current setup step and enter whole counts or a valid price' using errcode='22023';
 end if;
 return public.read_depot_preprice_opening(p_business_id);
end;
$save$;
revoke all on function public.save_depot_preprice_opening(uuid,uuid,text,integer,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.save_depot_preprice_opening(uuid,uuid,text,integer,integer) to authenticated;

-- The same readiness predicate is used by the review and activation paths.
-- Do not mark a depot ready with an outstanding physical draft.
do $readiness$
declare
 src text:=pg_get_functiondef('public.preview_business_opening_readiness(uuid)'::regprocedure);
 anchor constant text:='and v_operational_events=0;';
begin
 if src is null or (length(src)-length(replace(src,anchor,'')))/length(anchor)<>1 then
  raise exception 'Opening readiness guard drift';
 end if;
 execute replace(src,anchor,'and v_operational_events=0 and not exists(
  select 1 from private.depot_preprice_opening where business_id=p_business_id and product_id is null);');
end;
$readiness$;
commit;
