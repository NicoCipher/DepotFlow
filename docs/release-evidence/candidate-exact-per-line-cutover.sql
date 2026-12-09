-- Stage after the scoped v3 writer. This does NOT enable v4 or modify any
-- sale, tender, ledger or stock rows. Run only as one transaction.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create function private.exact_checkout_per_line_charge(p_ratios jsonb)
returns jsonb language plpgsql immutable security invoker set search_path to ''
as $$
declare
  ratio jsonb;
  n numeric;
  d numeric;
  line numeric;
  total numeric := 0;
  lines jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_ratios) is distinct from 'array' or
     jsonb_array_length(p_ratios) not between 1 and 100 then
    raise exception using errcode='22023',message='Check sale amounts.';
  end if;
  for ratio in select value from jsonb_array_elements(p_ratios) loop
    if jsonb_typeof(ratio) is distinct from 'array' then
      raise exception using errcode='22023',message='Check sale amounts.';
    end if;
    if jsonb_array_length(ratio) <> 2 or coalesce((ratio->>0) !~ '^[0-9]{1,50}$',true)
       or coalesce((ratio->>1) !~ '^[1-9][0-9]{0,11}$',true) then
      raise exception using errcode='22023',message='Check sale amounts.';
    end if;
    n := (ratio->>0)::numeric;
    d := (ratio->>1)::numeric * 1000;
    line := div(n + d - 1,d) * 1000;
    total := total + line;
    if total > 214748364700 then
      raise exception using errcode='22023',message='Sale total is too large.';
    end if;
    lines := lines || jsonb_build_array(line);
  end loop;
  return jsonb_build_object('totalKobo',total,'subtotalKobo',total,'roundingKobo',0,'lineKobo',lines);
end;
$$;
revoke all on function private.exact_checkout_per_line_charge(jsonb) from public,anon,authenticated,service_role;

alter table private.exact_checkout_gate add column price_version text not null default 'exact-naira10-up-v3'
  check (price_version in ('exact-naira10-up-v3','exact-naira10-per-line-v4'));
alter table private.exact_receipt_rounding drop constraint exact_receipt_rounding_price_version_check,
 add constraint exact_receipt_rounding_price_version_check check (
   price_version='exact-naira10-up-v3' or
   (price_version='exact-naira10-per-line-v4' and rounding_kobo=0));

create function public.depot_exact_checkout_price_version(p_business_id uuid)
returns text language sql stable security definer set search_path to ''
as $$
 select g.price_version from private.exact_checkout_gate g
 where auth.uid() is not null and g.singleton and g.enabled and g.business_id=p_business_id
   and private.business_sale_write_allowed(p_business_id,auth.uid());
$$;
revoke all on function public.depot_exact_checkout_price_version(uuid) from public,anon,authenticated,service_role;
grant execute on function public.depot_exact_checkout_price_version(uuid) to authenticated;
notify pgrst,'reload schema';

do $stage$
declare
  definition text := pg_get_functiondef(
    'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
  decl constant text := $a$  v_exact boolean := false;$a$;
  version_test constant text := $a$  if v_exact then
    if jsonb_array_length(p_lines) > 100 or exists (
      select from jsonb_array_elements(p_lines) x
        where (x->>'priceVersion') is distinct from 'exact-naira10-up-v3'$a$;
  gate constant text := $a$    from private.exact_checkout_gate where singleton for share),false) is distinct from v_exact then$a$;
  calc constant text := $a$    v_exact_charge := private.exact_checkout_charge(v_exact_ratios);$a$;
  evidence constant text := $a$    values(v_id,p_business_id,'exact-naira10-up-v3',$a$;
  anchor text;
begin
  foreach anchor in array array[decl,version_test,gate,calc,evidence] loop
    if (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1 then
      raise exception 'Exact checkout writer changed; leave existing pricing in place.';
    end if;
  end loop;
  definition := replace(definition,decl,decl || E'\n  v_price_version text;');
  definition := replace(definition,version_test,$b$  if v_exact then
    v_price_version := p_lines->0->>'priceVersion';
    if coalesce(v_price_version not in ('exact-naira10-up-v3','exact-naira10-per-line-v4'),true) or
      jsonb_array_length(p_lines) > 100 or exists (
      select from jsonb_array_elements(p_lines) x
        where (x->>'priceVersion') is distinct from v_price_version$b$);
  -- The existing gate SELECT locks the row through the transaction. Test
  -- the selected version after it, and after the existing request replay.
  definition := replace(definition,gate,$b$    from private.exact_checkout_gate where singleton for share),false) is distinct from v_exact
    or (v_exact and v_price_version is distinct from (select price_version
      from private.exact_checkout_gate where singleton and enabled and business_id=p_business_id)) then$b$);
  definition := replace(definition,calc,$b$    v_exact_charge := case when v_price_version='exact-naira10-per-line-v4'
      then private.exact_checkout_per_line_charge(v_exact_ratios)
      else private.exact_checkout_charge(v_exact_ratios) end;$b$);
  definition := replace(definition,evidence,$b$    values(v_id,p_business_id,v_price_version,$b$);
  execute definition;
end;
$stage$;
commit;
