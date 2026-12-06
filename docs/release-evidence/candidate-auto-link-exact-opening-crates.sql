-- A publisher can assert that the existing catalogue ID already denotes one
-- exact bottle and crate variant. Never infer that from a brand name or pocket
-- count alone. Previous owner confirmations and quantities remain untouched.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table private.crate_reference_drinks
 add column auto_link_saved_counts boolean not null default false,
 add constraint exact_saved_count_requires_published_reference check (
  not auto_link_saved_counts or (setup_ready and bottle_size is not null
   and btrim(bottle_size)<>'' and btrim(bottle_group)<>'' and btrim(exchange_group)<>'')
 );

create table private.depot_opening_crate_auto_links (
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 reference_version integer not null,
 crate_code text not null,
 pockets integer not null check (pockets between 1 and 120),
 old_count_kind text not null check (old_count_kind='crate'),
 full_crates integer not null check (full_crates>=0),
 loose_bottles integer not null check (loose_bottles>=0),
 original_count_revision uuid not null,
 linked_at timestamptz not null default clock_timestamp(),
 primary key (business_id,catalogue_id),
 foreign key (reference_version,catalogue_id) references private.crate_reference_drinks(version,catalogue_id),
 foreign key (reference_version,crate_code) references private.crate_reference_types(version,code)
);
alter table private.depot_opening_crate_auto_links enable row level security;
revoke all on private.depot_opening_crate_auto_links from public,anon,authenticated,service_role;

create function private.link_exact_saved_opening_crates() returns trigger
language plpgsql security definer set search_path='' as $link$
declare
 depot uuid;
 pack integer;
begin
 if tg_op='UPDATE' then
  -- Published auto-links cannot be silently reinterpreted in place.
  if (old.auto_link_saved_counts or exists(select from private.depot_opening_crate_auto_links a
      where a.reference_version=old.version and a.catalogue_id=old.catalogue_id))
    and (new.version,new.catalogue_id,new.crate_code,new.bottle_size,new.bottle_group,new.exchange_group)
    is distinct from (old.version,old.catalogue_id,old.crate_code,old.bottle_size,old.bottle_group,old.exchange_group)
  then raise exception 'Publish a new version instead of rewriting a linked crate' using errcode='22023'; end if;
 end if;
 if not new.auto_link_saved_counts or new.version is distinct from (select max(version) from private.crate_reference_releases)
 then return new; end if;
 select t.pockets into pack from private.crate_reference_types t
  where t.version=new.version and t.code=new.crate_code for share;
 if pack is null then raise exception 'An exact crate needs a verified pocket count' using errcode='22023'; end if;

 for depot in
  select d.business_id from private.depot_bulk_drink_counts d
  join private.businesses b on b.id=d.business_id
  join private.depot_opening_drink_selection s on s.business_id=d.business_id and d.catalogue_id=any(s.catalogue_ids)
  where d.catalogue_id=new.catalogue_id and d.count_pack_kind='crate' and d.pockets=pack
   and d.reference_version is null and d.crate_code is null and d.full_crates is not null
   and b.status='setup' and b.legacy_singleton is null
  order by d.business_id
 loop
  -- A catalogue update holds the reference row first. Use NOWAIT/try-lock
  -- to avoid deadlocking with owner count edits or the stock writer.
  perform 1 from private.businesses b where b.id=depot and b.status='setup'
   and b.legacy_singleton is null for share nowait;
  if not found then continue; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('depotflow-assortment:'||depot::text,0))
   then raise exception 'A depot is saving setup; retry the catalogue publication' using errcode='55P03'; end if;
  -- Selection and effective count are reread after taking the same lock as
  -- selection edits, crate confirmation and quantity corrections.
  if exists(select from public.products where business_id=depot)
    or exists(select from public.stock where business_id=depot)
    or not exists(select from private.depot_opening_drink_selection s
      where s.business_id=depot and new.catalogue_id=any(s.catalogue_ids))
  then continue; end if;

  with bound as (
   update private.depot_bulk_drink_counts d set reference_version=new.version,
    crate_code=new.crate_code,count_pack_kind=null
   where d.business_id=depot and d.catalogue_id=new.catalogue_id
     and d.count_pack_kind='crate' and d.pockets=pack and d.full_crates is not null
     and d.reference_version is null and d.crate_code is null
   returning d.*
  )
  insert into private.depot_opening_crate_auto_links
   (business_id,catalogue_id,reference_version,crate_code,pockets,old_count_kind,full_crates,loose_bottles,original_count_revision)
  select d.business_id,d.catalogue_id,d.reference_version,d.crate_code,d.pockets,'crate',
   coalesce(e.new_full,d.full_crates),coalesce(e.new_loose,d.loose_bottles),coalesce(e.revision,d.catalogue_id)
  from bound d left join lateral (
   select revision,new_full,new_loose from private.depot_opening_count_corrections h
   where h.business_id=d.business_id and h.catalogue_id=d.catalogue_id order by h.id desc limit 1
  ) e on true;
 end loop;
 return new;
end $link$;
revoke all on function private.link_exact_saved_opening_crates() from public,anon,authenticated,service_role;
create trigger connect_exact_saved_opening_crates after insert or update on private.crate_reference_drinks
 for each row execute function private.link_exact_saved_opening_crates();

-- Enable only the two labels whose exact stored IDs, crate and bottle were
-- approved. The isolated replay predates those two data rows, so this update
-- correctly does nothing there; the fixture separately models a publication.
update private.crate_reference_drinks set auto_link_saved_counts=true
 where version=1 and setup_ready and bottle_size='60 cl' and crate_code='nb12'
 and ((catalogue_id='0ac8b99a-fb0f-46db-966b-c1c8f797d8d8' and bottle_group='nb-legend-big')
   or (catalogue_id='6a0aff64-92d9-4c23-8a25-d125f3690e4d' and bottle_group='nb-turbo-big'));
commit;
