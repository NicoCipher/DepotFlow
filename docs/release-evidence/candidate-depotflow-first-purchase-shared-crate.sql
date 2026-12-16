-- Rehearsal only: first stock purchase can materialize an approved physical
-- crate reference for a new depot, never stock or selling prices during setup.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

-- Single DepotFlow catalogue permission, never a per-depot toggle. Future
-- curated mappings carry this property in their reference release.
alter table private.crate_reference_drinks add column receive_ready boolean not null default false;
do $seed$
declare n integer;
begin
 update private.crate_reference_drinks d set receive_ready=true
 from public.product_catalogue sku,private.crate_reference_types t
 where sku.id=d.catalogue_id and (t.version,t.code)=(d.version,d.crate_code)
   and d.version=(select max(version) from private.crate_reference_releases)
   and (sku.name,t.code,t.pockets,t.brewery) in
    (('Life','nb12',12,'NB'),('Radler','nb-radler20',20,'NB'),
     ('Big Ice','gn12',12,'Guinness'),('Origin','gn12',12,'Guinness'));
 get diagnostics n=row_count;
 if n<>4 then raise exception 'Verified crate catalogue baseline changed, got %',n; end if;
end
$seed$;

create function private.depotflow_first_receiving_crate(p_depot uuid,p_catalogue uuid)
returns table(reference_version integer, code text, label text, family text, units integer)
language sql stable set search_path='' as $ref$
  select t.version,t.code,t.label,t.brewery,t.pockets
  from private.crate_reference_drinks d
  join private.crate_reference_types t on (t.version,t.code)=(d.version,d.crate_code)
  join public.product_catalogue sku on sku.id=d.catalogue_id
  where d.catalogue_id=p_catalogue and d.version=(select max(version) from private.crate_reference_releases)
    and d.receive_ready and t.pockets is not null
    and not exists(select 1 from private.depot_crate_reference_links l
      where l.business_id=p_depot and l.crate_code=t.code)
    and not exists(select 1 from public.crate_types old
      where old.business_id=p_depot
        and (old.variant=t.code or (old.empty_family=t.brewery
          and (old.pocket_count is null or old.pocket_count=t.pockets)
          and not exists(select 1 from private.depot_crate_reference_links l
            where l.business_id=p_depot and l.crate_type_id=old.id))))
$ref$;
revoke all on function private.depotflow_first_receiving_crate(uuid,uuid)
  from public,anon,authenticated,service_role;

create function pg_temp.df_shared_crate_splice(s text,a text,b text)
returns text language plpgsql set search_path='' as $fn$
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then
  raise exception 'First receiving crate baseline changed: %',left(a,90);
 end if;
 return replace(s,a,b);
end
$fn$;

do $patch$
declare s text;
begin
 s:=pg_get_functiondef('private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure);
 s:=pg_temp.df_shared_crate_splice(s,
  $a$(('Life',12,'nb12'),('Big Ice',12,'gn12'),('Origin',12,'gn12'),('Radler',20,'nb-radler20'))$a$,
  $b$(select sku.name,t.pockets,t.code from private.crate_reference_drinks d
       join private.crate_reference_types t on (t.version,t.code)=(d.version,d.crate_code)
       join public.product_catalogue sku on sku.id=d.catalogue_id
       where d.catalogue_id=e.id and d.version=e.version and d.receive_ready)$b$);

 s:=pg_temp.df_shared_crate_splice(s,$a$
$function$$a$,$b$
 union all
 select sku.name,t.units,t.family,null::uuid,'shared:'||t.code
 from public.product_catalogue sku
 cross join lateral private.depotflow_first_receiving_crate(p_depot,sku.id) t
 where sku.id=p_catalogue
$function$$b$);
 execute s;

 s:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 s:=pg_temp.df_shared_crate_splice(s,$a$'ready',r.crate_id is not null or$a$,
  $b$'ready',r.crate_id is not null or left(r.bootstrap_code,7)='shared:' or$b$);
 execute s;

 s:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 s:=pg_temp.df_shared_crate_splice(s,
 $a$  if tg_op='INSERT' and tg_table_schema='public' and tg_table_name='crate_types' then
    if new.name='Medium Heineken crate'$a$,
 $b$  if tg_op='INSERT' and tg_table_schema='public' and tg_table_name='crate_types' then
    if not new.is_legacy and exists(
      select 1 from private.first_purchase_product_context x
      cross join lateral private.depotflow_first_receiving_crate(x.depot_id,x.catalogue_id) t
      where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.depot_id=new.business_id and x.crate_id=new.id
        and x.family=t.family and x.units=t.units and new.variant=t.code and new.name=t.label
        and new.empty_family=t.family and new.pocket_count=t.units
    ) then return new; end if;
    if new.name='Medium Heineken crate'$b$);
 execute s;

 s:=pg_get_functiondef('private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer)'::regprocedure);
 s:=pg_temp.df_shared_crate_splice(s,$a$ v_sealed boolean;$a$,$b$ v_sealed boolean;
 v_shared record;$b$);
 -- Resolve after the locks. Another drink received into the same physical
 -- crate while we were waiting must be reused, not bootstrapped a second time.
 s:=pg_temp.df_shared_crate_splice(s,$a$ select * into v_map from private.first_catalogue_purchase_identity(p_business_id,p_catalogue_id);
 if not found or v_map.units is distinct from p_expected_units then raise exception 'No verified purchase pack for this catalogue drink' using errcode='22023'; end if;
 v_sealed:=coalesce(v_map.bootstrap_code in ('carton_cans','pack_bottles'),false);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('depotflow-assortment:'||p_business_id::text,0));$a$,
 $b$ perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select * into v_map from private.first_catalogue_purchase_identity(p_business_id,p_catalogue_id);
 if not found or v_map.units is distinct from p_expected_units then raise exception 'No verified purchase pack for this catalogue drink' using errcode='22023'; end if;
 v_sealed:=coalesce(v_map.bootstrap_code in ('carton_cans','pack_bottles'),false);$b$);
 s:=pg_temp.df_shared_crate_splice(s,$a$   elsif v_map.bootstrap_code='medium-heineken20' then$a$,
 $b$   elsif left(v_map.bootstrap_code,7)='shared:' then
     select * into v_shared from private.depotflow_first_receiving_crate(p_business_id,p_catalogue_id) t
      where 'shared:'||t.code=v_map.bootstrap_code and t.units=v_map.units and t.family=v_map.brewery;
     if not found then raise exception 'Shared physical crate changed; review the purchase' using errcode='22023'; end if;
     v_crate:=pg_catalog.gen_random_uuid();
   elsif v_map.bootstrap_code='medium-heineken20' then$b$);
 s:=pg_temp.df_shared_crate_splice(s,$a$   if v_map.crate_id is null and not v_sealed then
     insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
      values(v_crate,p_business_id,'Medium Heineken crate','NB',20,'medium-heineken20',false);
   end if;$a$,
 $b$   if v_map.crate_id is null and not v_sealed then
     if left(v_map.bootstrap_code,7)='shared:' then
       insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
         values(v_crate,p_business_id,v_shared.label,v_shared.family,v_shared.units,v_shared.code,false);
       insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
         values(p_business_id,v_crate,v_shared.reference_version,v_shared.code);
     else
       insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
         values(v_crate,p_business_id,'Medium Heineken crate','NB',20,'medium-heineken20',false);
     end if;
   end if;$b$);
 s:=pg_temp.df_shared_crate_splice(s,$a$      returning * into v_product;
   delete from private.first_purchase_product_context$a$,
 $b$      returning * into v_product;
   insert into private.depot_drink_reference_links(business_id,product_id,version,catalogue_id)
    select p_business_id,v_product.id,d.version,d.catalogue_id
    from private.crate_reference_drinks d
    join private.depot_crate_reference_links l on l.business_id=p_business_id
      and l.crate_type_id=v_product.crate_type_id and l.crate_code=d.crate_code
    where d.catalogue_id=p_catalogue_id and d.receive_ready
      and d.version=(select max(version) from private.crate_reference_releases)
    on conflict (business_id,product_id) do nothing;
   delete from private.first_purchase_product_context$b$);
 execute s;
end
$patch$;
commit;
