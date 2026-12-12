-- Support a declared complete Guinness set source on a new Big Ice line.
-- Exact same-crate stock remains separate. No identified 24-pocket or loose
-- bottle substitutions are permitted by this migration.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

create function private.big_ice_guinness_complete_set_allowed(d uuid, sku uuid, crate uuid)
returns boolean language sql stable set search_path='' as $policy$
 select exists (
   select 1 from private.crate_reference_drinks r
   join public.product_catalogue p on p.id=r.catalogue_id and p.name='Big Ice'
   join private.depot_crate_reference_links l on l.business_id=d and l.crate_type_id=crate and l.crate_code=r.crate_code
   join public.crate_types t on t.id=l.crate_type_id and t.business_id=l.business_id
   where r.catalogue_id=sku and r.receive_ready and r.crate_code='gn12'
     and r.version=(select max(version) from private.crate_reference_releases)
     and not t.is_legacy and t.pocket_count=12 and t.empty_family='Guinness'
 );
$policy$;
revoke all on function private.big_ice_guinness_complete_set_allowed(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function pg_temp.big_ice_replace(s text,a text,b text) returns text
language plpgsql set search_path='' as $patch$
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Big Ice exchange baseline changed: %',left(a,90); end if;
 return replace(s,a,b);
end
$patch$;
do $install$
declare s text;
begin
 s:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 s:=pg_temp.big_ice_replace(s,$a$'plannedCrateId',r.crate_id,$a$,$b$'plannedCrateId',r.crate_id,
   'plannedGuinnessSets',case when private.big_ice_guinness_complete_set_allowed(p_business_id,p.id,r.crate_id)
      then coalesce((private.available_brewery_return_sets(p_business_id)->>'GN')::integer,0) end,$b$);
 execute s;

 s:=pg_get_functiondef('private.record_mixed_stock_purchase(uuid,uuid,date,jsonb)'::regprocedure);
 s:=pg_temp.big_ice_replace(s,$a$ staged jsonb;$a$,$b$ staged jsonb;
 sent_pool integer;
 expected_pool integer;$b$);
 s:=pg_temp.big_ice_replace(s,$a$     if coalesce((j->>'full_crates_out')$a$,$b$     sent_pool:=coalesce((j->>'brewery_returns_out')::integer,0);
     expected_pool:=(j->>'expected_brewery_returns')::integer;
     if sent_pool<0 or (sent_pool=0 and expected_pool is not null)
       or (sent_pool>0 and (expected_pool is null or expected_pool<sent_pool
         or not private.big_ice_guinness_complete_set_allowed(p_business_id,(j->>'catalogue_id')::uuid,(j->>'crate_type_id')::uuid)))
       then raise exception 'Choose a verified complete Guinness return source' using errcode='22023'; end if;
     if coalesce((j->>'full_crates_out')$b$);
 s:=pg_temp.big_ice_replace(s,$a$          or (j->>'expected_empties')::integer < (j->>'full_crates_out')::integer$a$,
 $b$          or sent_pool>(j->>'full_crates_out')::integer
          or (j->>'expected_empties')::integer < (j->>'full_crates_out')::integer-sent_pool$b$);
 s:=pg_temp.big_ice_replace(s,$a$                                        'expected_empties',(j->>'expected_empties')::integer);
     end if;$a$,$b$                                        'expected_empties',(j->>'expected_empties')::integer);
     elsif sent_pool>0 then raise exception 'Enter all full empties actually sent' using errcode='22023';
     end if;
     if sent_pool>0 then
       staged:=staged||jsonb_build_object('brewery_returns_out',sent_pool,'expected_brewery_returns',expected_pool);
     end if;$b$);
 s:=pg_temp.big_ice_replace(s,$a$'full_crates_out','expected_empties']$a$,$b$'full_crates_out','expected_empties','brewery_returns_out','expected_brewery_returns']$b$);
 execute s;

 s:=pg_get_functiondef('private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure);
 s:=pg_temp.big_ice_replace(s,$a$  v_scoped boolean:=false;$a$,$b$  v_scoped boolean:=false;
  v_guard_purchase_only boolean:=false;$b$);
 s:=pg_temp.big_ice_replace(s,$a$ and not c.is_legacy and c.variant='medium-heineken20'
      )) and p.bottles_returnable$a$,
 $b$ and not c.is_legacy and c.variant='medium-heineken20'
      ) or (p.purchase_only and not p.is_active and p_count>0 and p_alternate_count=0
        and private.big_ice_guinness_complete_set_allowed(p_business_id,p.catalogue_product_id,p_crate_type_id)))
      and p.bottles_returnable$b$);
 s:=pg_temp.big_ice_replace(s,$a$  insert into public.stock_movements($a$,$b$  select exists(select 1 from public.products p where p.business_id=p_business_id and p.id=p_product_id
    and p.purchase_only and not p.is_active and private.big_ice_guinness_complete_set_allowed(p_business_id,p.catalogue_product_id,p_crate_type_id))
    into v_guard_purchase_only;
  if v_guard_purchase_only then
    insert into private.purchase_only_receive_boundary
     values(txid_current(),auth.uid(),p_business_id,p_product_id,p_movement_id,p_crate_type_id,v_add::integer,v_new);
  end if;
  insert into public.stock_movements($b$);
 s:=pg_temp.big_ice_replace(s,$a$  if v_scoped then
    delete from private.pilot_stock_receive_context$a$,$b$  if v_guard_purchase_only then
    delete from private.purchase_only_receive_boundary where tx=txid_current();
  end if;
  if v_scoped then
    delete from private.pilot_stock_receive_context$b$);
 execute s;
end
$install$;
commit;
