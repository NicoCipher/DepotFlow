-- Install after the exact quote, narrow line precision, receipt and writer
-- candidates, in the same transaction. No depot is enabled by installation.
alter table private.exact_checkout_gate add column business_id uuid
 references private.businesses(id) on delete restrict;
alter table private.exact_checkout_gate add constraint exact_checkout_has_depot
 check (not enabled or business_id is not null);

create function public.can_use_exact_depot_checkout(p_business_id uuid)
 returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.uid() is not null
   and private.business_sale_write_allowed(p_business_id,auth.uid())
   and exists(select 1 from private.exact_checkout_gate
     where singleton and enabled and business_id=p_business_id),false);
$$;
revoke all on function public.can_use_exact_depot_checkout(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_use_exact_depot_checkout(uuid) to authenticated;

-- Existing replays return before this check. A stale browser cannot save a
-- sale under the old calculation after activation, or the new one after pause.
do $scoped_pricing$
declare
 def text := pg_get_functiondef(
   'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 anchor constant text := $before$  if v_exact then
    perform 1 from private.exact_checkout_gate where singleton and enabled for share;
    if not found then raise exception using errcode='42501',message='Exact checkout pricing is not available.'; end if;
  end if;$before$;
begin
 if (length(def)-length(replace(def,anchor,'')))/length(anchor) <> 1 then
   raise exception 'Exact pricing writer baseline differs';
 end if;
 execute replace(def,anchor,$after$  if coalesce((select enabled and business_id=p_business_id
    from private.exact_checkout_gate where singleton for share),false) is distinct from v_exact then
    raise exception using errcode='22023',message='Checkout pricing changed. Refresh and review the sale again.';
  end if;$after$);
end;
$scoped_pricing$;
