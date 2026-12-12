-- Disposable Tiger 20 tranche; requires the separately rehearsed family policy.
-- Reuse the existing owner-scoped receiving paths, receipt and pool ledger.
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

do $patch$
declare
 s text;
 target regprocedure;
begin
 s:=pg_get_functiondef('private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$
$function$$a$,$b$
 union all
 select c.name,p.incoming_pack_units,p.family,null::uuid,'nb-tiger20'
 from public.product_catalogue c
 cross join lateral private.depotflow_complete_family_purchase_policy(c.id) p
 where c.id=p_catalogue and c.name='Tiger' and p.family='NB' and p.incoming_pack_units=20
$function$$b$);
 execute s;

 s:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$if new.name='Medium Heineken crate' and new.pocket_count=20 and new.empty_family='NB'
       and new.variant='medium-heineken20' and not new.is_legacy$a$,$b$if new.pocket_count=20 and new.empty_family='NB' and not new.is_legacy
       and ((new.name='Medium Heineken crate' and new.variant='medium-heineken20')
         or (new.name='Tiger crate' and new.variant='nb-tiger20' and exists(
           select 1 from private.first_purchase_product_context x
           join public.product_catalogue sku on sku.id=x.catalogue_id and sku.name='Tiger'
           cross join lateral private.depotflow_complete_family_purchase_policy(sku.id) pol
           where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid()
             and x.depot_id=new.business_id and x.crate_id=new.id
             and pol.family='NB' and pol.incoming_pack_units=new.pocket_count)))$b$);
 execute s;

 foreach target in array array[
   'private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer)'::regprocedure,
   'private.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer)'::regprocedure
 ] loop
   s:=pg_get_functiondef(target);
   s:=pg_temp.df_tiger_splice(s,$a$elsif v_map.bootstrap_code='medium-heineken20' then$a$,
     $b$elsif v_map.bootstrap_code in ('medium-heineken20','nb-tiger20') then$b$);
   s:=pg_temp.df_tiger_splice(s,$a$lower(btrim(name))='medium heineken crate'$a$,
     $b$lower(btrim(name))=lower(v_map.name||' crate')$b$);
   s:=pg_temp.df_tiger_splice(s,$a$Verify this depot’s existing Medium Heineken crate first$a$,
     $b$Verify this depot’s existing drink crate first$b$);
   s:=pg_temp.df_tiger_splice(s,$a$'Medium Heineken crate','NB',20,'medium-heineken20',false$a$,
     $b$v_map.name||' crate',v_map.brewery,v_map.units,v_map.bootstrap_code,false$b$);
   if target='private.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer)'::regprocedure then
     s:=pg_temp.df_tiger_splice(s,$a$v_map.bootstrap_code is distinct from 'medium-heineken20'$a$,
       $b$not coalesce(v_map.bootstrap_code in ('medium-heineken20','nb-tiger20') and v_map.brewery='NB',false)$b$);
   end if;
   execute s;
 end loop;

 s:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$lower(btrim(ct.name))='medium heineken crate'$a$,
   $b$lower(btrim(ct.name))=lower(p.name||' crate')$b$);
 execute s;

 s:=pg_get_functiondef('private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure);
 s:=pg_temp.df_tiger_splice(s,$a$and p.catalogue_product_id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69'
        and p.bottles_per_crate=20 and c.pocket_count=20 and c.empty_family='NB'
        and not c.is_legacy and c.variant='medium-heineken20'$a$,
   $b$and p.bottles_per_crate=20 and c.pocket_count=20 and c.empty_family='NB'
        and not c.is_legacy and (
          (p.catalogue_product_id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69' and c.variant='medium-heineken20')
          or (c.variant='nb-tiger20' and c.name='Tiger crate' and exists(
            select 1 from public.product_catalogue sku
            cross join lateral private.depotflow_complete_family_purchase_policy(sku.id) pol
            where sku.id=p.catalogue_product_id and sku.name='Tiger'
              and pol.family=c.empty_family and pol.incoming_pack_units=p.bottles_per_crate))
        )$b$);
 execute s;
end
$patch$;
commit;
