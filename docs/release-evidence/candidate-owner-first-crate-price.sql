-- Disposal rehearsal. New stock stays unavailable to Sales until the owner
-- saves a valid first price for a verified returnable pack. Sealed packs are
-- deliberately excluded from this path pending their own sales-unit handling.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
create function pg_temp.df_first_price_splice(s text,a text,b text)
returns text language plpgsql set search_path='' as $fn$
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then
  raise exception 'First-price baseline changed: %',left(a,90);
 end if;
 return replace(s,a,b);
end
$fn$;
do $patch$
declare s text;
begin
 s:=pg_get_functiondef('private.owner_depot_crate_selling_prices(uuid)'::regprocedure);
 s:=pg_temp.df_first_price_splice(s,$a$'revision',h.revision$a$,$b$'revision',h.revision,'needsFirstPrice',p.purchase_only$b$);
 s:=pg_temp.df_first_price_splice(s,$a$and p.is_active and p.bottles_returnable$a$,
 $b$and p.bottles_returnable and (
      p.is_active or (p.purchase_only and not p.is_active and p.full_crate_price=0
        and p.catalogue_product_id is not null and p.bottle_type is not null and p.empty_family=t.empty_family)
    )$b$);
 execute s;

 s:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 s:=pg_temp.df_first_price_splice(s,$a$if (pg_catalog.to_jsonb(old)-'full_crate_price') = (pg_catalog.to_jsonb(new)-'full_crate_price')
       and private.depot_crate_selling_price_context_matches($a$,
 $b$if ((pg_catalog.to_jsonb(old)-'full_crate_price') = (pg_catalog.to_jsonb(new)-'full_crate_price')
       or (old.purchase_only and not old.is_active and old.full_crate_price=0
         and not new.purchase_only and new.is_active and new.full_crate_price>0
         and (pg_catalog.to_jsonb(old)-array['full_crate_price','purchase_only','is_active']) =
             (pg_catalog.to_jsonb(new)-array['full_crate_price','purchase_only','is_active'])))
       and private.depot_crate_selling_price_context_matches($b$);
 execute s;

 s:=pg_get_functiondef('private.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer)'::regprocedure);
 s:=pg_temp.df_first_price_splice(s,$a$v_old integer;$a$,$b$v_old integer;
  v_pending boolean;$b$);
 s:=pg_temp.df_first_price_splice(s,$a$select p.full_crate_price into v_old$a$,
 $b$select p.full_crate_price,p.purchase_only into v_old,v_pending$b$);
 s:=pg_temp.df_first_price_splice(s,$a$and p.is_active and p.bottles_returnable$a$,
 $b$and p.bottles_returnable and (
      p.is_active or (p.purchase_only and not p.is_active and p.full_crate_price=0
        and p.catalogue_product_id is not null and p.bottle_type is not null and p.empty_family=t.empty_family)
    )$b$);
 s:=pg_temp.df_first_price_splice(s,$a$update public.products set full_crate_price=p_price$a$,
 $b$update public.products set full_crate_price=p_price,
      purchase_only=case when v_pending then false else purchase_only end,
      is_active=case when v_pending then true else is_active end$b$);
 execute s;
end
$patch$;

-- One bounded scalar for Home rather than shipping the complete price list.
-- The existing owner-only reader keeps authorization and eligibility in sync.
create function public.owner_depot_first_crate_price_count(p_business_id uuid)
returns integer language sql stable security invoker set search_path='' as $count$
 select count(*)::integer
 from pg_catalog.jsonb_array_elements(private.owner_depot_crate_selling_prices(p_business_id)) as price_row(value)
 where price_row.value->'needsFirstPrice'='true'::jsonb
$count$;
revoke all on function public.owner_depot_first_crate_price_count(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_depot_first_crate_price_count(uuid) to authenticated;
commit;
