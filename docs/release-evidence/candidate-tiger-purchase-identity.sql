-- Candidate only: existing exact Tiger purchase identity, no data mutation.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
do $verify$
declare
  target regprocedure:='private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure;
  prior_owner oid; prior_acl aclitem[];
begin
  if md5(pg_get_functiondef(target))<>'921c57e1399fccf71ad0d1e9e3e34068'
  then raise exception 'First catalogue purchase identity changed since review'; end if;
  select proowner,proacl into strict prior_owner,prior_acl from pg_proc where oid=target;
  execute $candidate$
CREATE OR REPLACE FUNCTION private.first_catalogue_purchase_identity(p_depot uuid, p_catalogue uuid)
 RETURNS TABLE(name text, units integer, brewery text, crate_id uuid, bootstrap_code text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with eligible as (
   select c.id,c.name,o.pockets,o.crate_code,o.version,t.brewery, 
     coalesce((select count(*)=1 from private.depot_crate_reference_links l
       join public.crate_types ct on (ct.id,ct.business_id)=(l.crate_type_id,l.business_id)
       join private.crate_reference_types old on (old.version,old.code)=(l.version,l.crate_code)
       where l.business_id=p_depot and l.crate_code=o.crate_code
        and not ct.is_legacy and ct.pocket_count=o.pockets and ct.empty_family=t.brewery
        and old.pockets=o.pockets and old.brewery=t.brewery),false) only_one,
     (select ct.id from private.depot_crate_reference_links l
       join public.crate_types ct on (ct.id,ct.business_id)=(l.crate_type_id,l.business_id)
       join private.crate_reference_types old on (old.version,old.code)=(l.version,l.crate_code)
       where l.business_id=p_depot and l.crate_code=o.crate_code
        and not ct.is_legacy and ct.pocket_count=o.pockets and ct.empty_family=t.brewery
        and old.pockets=o.pockets and old.brewery=t.brewery
       order by l.version desc,ct.id limit 1) linked
   from public.product_catalogue c join private.depot_opening_count_options() o on o.catalogue_id=c.id
   left join private.crate_reference_types t on (t.version,t.code)=(o.version,o.crate_code)
   where c.id=p_catalogue
 )
 select e.name,e.pockets,e.brewery,e.linked,null::text from eligible e
 where e.only_one and (e.name,e.pockets,e.crate_code) in
  (select sku.name,t.pockets,t.code from private.crate_reference_drinks d
       join private.crate_reference_types t on (t.version,t.code)=(d.version,d.crate_code)
       join public.product_catalogue sku on sku.id=d.catalogue_id
       where d.catalogue_id=e.id and d.version=e.version and d.receive_ready)
 union all
 select e.name,e.pockets,'NB',null::uuid,'medium-heineken20' from eligible e
 join public.product_catalogue c on c.id=e.id
 where c.name='Medium Heineken' and c.manufacturer='NB' and e.pockets=20 and e.crate_code is null
   and exists(select 1 from private.depot_opening_count_packs p where p.catalogue_id=c.id and p.kind='crate' and p.units=20)
 union all
 select c.name,p.units,null::text,null::uuid,p.kind
 from private.depot_opening_count_packs p join public.product_catalogue c on c.id=p.catalogue_id
 where p.catalogue_id=p_catalogue and p.kind in ('carton_cans','pack_bottles')
 union all
 select sku.name,t.units,t.family,null::uuid,'shared:'||t.code
 from public.product_catalogue sku
 cross join lateral private.depotflow_first_receiving_crate(p_depot,sku.id) t
 where sku.id=p_catalogue
 union all
 select sku.name,20,'NB',link.crate_type_id,null::text
 from public.product_catalogue sku
 join private.depot_opening_count_packs pack on pack.catalogue_id=sku.id and pack.kind='crate' and pack.units=20
 join private.depot_opening_count_options() opt on opt.catalogue_id=sku.id
   and opt.count_pack_kind='crate' and opt.pockets=20 and opt.version is null and opt.crate_code is null
 join private.depot_crate_reference_links link on link.business_id=p_depot and link.version=1 and link.crate_code='nb-radler20'
 join private.crate_reference_types ref on (ref.version,ref.code)=(link.version,link.crate_code)
 join public.crate_types ct on (ct.business_id,ct.id)=(link.business_id,link.crate_type_id)
 where sku.id=p_catalogue and sku.id='2293e9e3-f9a3-4216-940d-07a644710868'::uuid
   and sku.name='Tiger' and sku.manufacturer='NB'
   and not exists(select 1 from private.crate_reference_drinks d where d.catalogue_id=sku.id)
   and not exists(select 1 from public.product_catalogue twin where twin.name='Tiger'
     and twin.manufacturer='NB' and twin.id<>sku.id)
   and ref.brewery='NB' and ref.pockets=20 and not ct.is_legacy
   and ct.variant='nb-radler20' and ct.pocket_count=20 and ct.empty_family='NB'
   and (select count(*) from private.depot_crate_reference_links l
     where l.business_id=p_depot and l.crate_code='nb-radler20')=1
   and exists(select 1 from private.crate_reference_drinks dr
     join public.product_catalogue radler on radler.id=dr.catalogue_id
     where (dr.version,dr.crate_code)=(link.version,link.crate_code)
       and radler.id='d750a597-8323-4af7-b9dc-7067bdd8c346'::uuid
       and radler.name='Radler' and radler.manufacturer='NB' and dr.receive_ready)
$function$;
$candidate$;
  if md5(pg_get_functiondef(target))<>'355023f11c29cdf4c49b4737fe2a408c'
    or not exists(select from pg_proc where oid=target and proowner=prior_owner and proacl is not distinct from prior_acl)
  then raise exception 'Purchase identity verification or existing ACL changed'; end if;
end;
$verify$;
commit;
