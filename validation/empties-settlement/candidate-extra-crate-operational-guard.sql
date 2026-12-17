-- Rollback-only rehearsal. Apply after both extra-crate candidates to the
-- exact hosted-CI-shaped guard. No production grants or gate changes.
begin;

do $reviewed_guard$
declare
 def text := pg_catalog.pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 anchor text := '  if tg_table_schema=''public'' and tg_op=''INSERT''';
 prefix text := $narrow$  if tg_table_schema='public' then
    if tg_table_name='empty_crate_stock' and tg_op='UPDATE' then
      if old.business_id=new.business_id and old.crate_type_id=new.crate_type_id
        and old.crate_type is not distinct from new.crate_type
        and private.is_exact_checkout_extra_crate_delta(
          'empty_crate_stock',new.business_id,null,new.crate_type_id,old.quantity,new.quantity)
      then return new; end if;
    elsif tg_table_name='crate_obligations' and tg_op in ('INSERT','UPDATE') then
      if exists(select 1 from public.crate_types c where c.id=new.crate_type_id
        and c.business_id=new.business_id and c.name=new.crate_type and not c.is_legacy)
        and (tg_op='INSERT' or (old.business_id=new.business_id
          and old.customer_id=new.customer_id and old.crate_type_id=new.crate_type_id
          and old.crate_type is not distinct from new.crate_type))
        and private.is_exact_checkout_extra_crate_delta(
          'crate_obligations',new.business_id,new.customer_id,new.crate_type_id,
          case when tg_op='INSERT' then 0 else old.quantity end,new.quantity)
      then return new; end if;
    end if;
  end if;

$narrow$;
begin
 anchor := anchor || pg_catalog.chr(10) || '     and tg_table_name in (''money_owed'',''customer_opening_balances'') then';
 if pg_catalog.md5(def) is distinct from '7c650539e25b4f19baf8dfad780d1410'
   or (length(def)-length(replace(def,anchor,'')))/length(anchor)<>1
 then raise exception 'Checkout guard changed; review the exact definition before enabling extra-crate writes'; end if;
 execute replace(def,anchor,prefix||anchor);
end $reviewed_guard$;

rollback;
