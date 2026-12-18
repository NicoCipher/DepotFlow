-- Disposable fixture extension for the previously captured exact single-crate
-- predicate. This is not a current production fingerprint or install approval.
begin;
do $guard$
declare
  target constant regprocedure:='private.is_exact_checkout_extra_crate_delta(text,uuid,uuid,uuid,integer,integer)'::regprocedure;
  anchor constant text:=E'\n );\n$function$\n';
  candidate constant text:=E'\n ) or private.is_exact_checkout_bare_crate_delta(\n     p_relation,p_depot,p_customer,p_crate_type,p_before,p_after\n );\n$function$\n';
  definition text; body text;
begin
  select p.prosrc,pg_catalog.pg_get_functiondef(p.oid) into strict body,definition from pg_proc p where p.oid=target;
  if pg_catalog.md5(body) is distinct from 'f41fc2ffa81561b723ea1ace5533fcf7'
      or (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) then
    raise exception 'Single-crate checkout predicate differs from the known disposable baseline.';
  end if;
  execute replace(definition,anchor,candidate);
end $guard$;
commit;
