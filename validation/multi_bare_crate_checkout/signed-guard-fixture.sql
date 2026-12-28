-- Synthetic browser fixture only: its baseline does not ship the historical
-- single-crate integration. Production uses the separately pinned extension,
-- never this fixture splice.
do $guard$
declare
  target constant regprocedure:='private.scope_legacy_operational_write()'::regprocedure;
  definition text:=pg_catalog.pg_get_functiondef(target);
  anchor constant text:=E'\nbegin\n';
  branch constant text:=$branch$
  if tg_table_schema='public' and tg_table_name='empty_crate_stock' and tg_op='UPDATE' then
    if old.business_id=new.business_id and old.crate_type_id=new.crate_type_id
      and old.crate_type is not distinct from new.crate_type
      and private.is_exact_checkout_bare_crate_delta('empty_crate_stock',new.business_id,null,new.crate_type_id,old.quantity,new.quantity)
    then return new; end if;
  elsif tg_table_schema='public' and tg_table_name='crate_obligations' and tg_op in ('INSERT','UPDATE') then
    if (tg_op='INSERT' and exists(select from public.crate_types where id=new.crate_type_id and business_id=new.business_id and name=new.crate_type)
      or (tg_op='UPDATE' and old.business_id=new.business_id and old.customer_id=new.customer_id
          and old.crate_type_id=new.crate_type_id and old.crate_type is not distinct from new.crate_type))
      and private.is_exact_checkout_bare_crate_delta('crate_obligations',new.business_id,new.customer_id,new.crate_type_id,
        case when tg_op='INSERT' then 0 else old.quantity end,new.quantity)
    then return new; end if;
  end if;
$branch$;
begin
  if (length(definition)-length(replace(definition,anchor,'')))<>length(anchor)
      or position('is_exact_checkout_bare_crate_delta' in definition)>0
  then raise exception 'Unexpected disposable checkout scope guard.'; end if;
  execute replace(definition,anchor,anchor||branch);
end $guard$;
