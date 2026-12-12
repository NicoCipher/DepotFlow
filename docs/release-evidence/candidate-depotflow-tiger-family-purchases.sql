-- Tiger's physical 20-pocket NB crate is the existing Radler-linked crate.
-- Do not create a crate row, infer a match from pocket count, or rewrite
-- historic crate labels. Complete NB exchange is separate from bottle identity.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
create function pg_temp.df_tiger_splice(s text,a text,b text)
returns text language plpgsql set search_path='' as $fn$
begin
  if (length(s)-length(replace(s,a,'')))/length(a)<>1 then
    raise exception 'Tiger receiving baseline changed: %',left(a,90);
  end if;
  return replace(s,a,b);
end
$fn$;

create function private.tiger_shared_nb20_crate(p_depot uuid)
returns uuid language sql stable set search_path='' as $map$
 select case when count(*)=1 then (array_agg(l.crate_type_id))[1] end
 from private.depot_crate_reference_links l
 join private.crate_reference_types ref on (ref.version,ref.code)=(l.version,l.crate_code)
 join public.crate_types ct on (ct.business_id,ct.id)=(l.business_id,l.crate_type_id)
 where l.business_id=p_depot and l.crate_code='nb-radler20'
   and ref.brewery='NB' and ref.pockets=20
   and not ct.is_legacy and ct.variant='nb-radler20' and ct.empty_family='NB' and ct.pocket_count=20
$map$;
revoke all on function private.tiger_shared_nb20_crate(uuid) from public,anon,authenticated,service_role;

do $patch$
declare s text;
begin
 s:=pg_get_functiondef('private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$
$function$$a$,$b$
 union all
 select c.name,p.incoming_pack_units,p.family,r.crate_id,'nb-radler20'
 from public.product_catalogue c
 cross join lateral private.depotflow_complete_family_purchase_policy(c.id) p
 cross join lateral (select private.tiger_shared_nb20_crate(p_depot) as crate_id) r
 where c.id=p_catalogue and c.name='Tiger' and p.family='NB' and p.incoming_pack_units=20
   and r.crate_id is not null
$function$$b$);
 execute s;

 s:=pg_get_functiondef('private.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$v_map.bootstrap_code is distinct from 'medium-heineken20'$a$,
   $b$not coalesce(v_map.brewery='NB' and (
     v_map.bootstrap_code='medium-heineken20'
     or (v_map.bootstrap_code='nb-radler20' and v_map.crate_id is not null)
   ),false)$b$);
 execute s;

 s:=pg_get_functiondef('private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$and p.catalogue_product_id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69'
        and p.bottles_per_crate=20 and c.pocket_count=20 and c.empty_family='NB'
        and not c.is_legacy and c.variant='medium-heineken20'$a$,
   $b$and p.bottles_per_crate=20 and c.pocket_count=20 and c.empty_family='NB'
        and not c.is_legacy and (
          (p.catalogue_product_id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69' and c.variant='medium-heineken20')
          or (c.id=private.tiger_shared_nb20_crate(p_business_id) and exists(
            select 1 from public.product_catalogue sku
            cross join lateral private.depotflow_complete_family_purchase_policy(sku.id) pol
            where sku.id=p.catalogue_product_id and sku.name='Tiger'
              and pol.family=c.empty_family and pol.incoming_pack_units=p.bottles_per_crate))
        )$b$);
 execute s;
end
$patch$;
commit;
