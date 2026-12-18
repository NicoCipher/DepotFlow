-- Disposable code-fit rehearsal only; not a migration or a live switch.
-- Requires the existing v4 writer and the mixed-mode stock preflight.
begin;
do $rehearsal$
declare
  writer constant regprocedure :=
    'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(writer);
  duplicate_guard constant text :=
    $old$  if v_count<>jsonb_array_length(p_lines) then raise exception using errcode='22023',message='Review duplicate drinks.'; end if;$old$;
  new_guard constant text :=
    $new$  if v_count<>jsonb_array_length(p_lines) then
    if not v_exact or v_price_version is distinct from 'exact-naira10-per-line-v4'
       or current_setting('depotflow.mixed_sale_rehearsal',true) is distinct from 'disposable-writer-fit-v1'
       or p_business_id::text is distinct from current_setting('depotflow.mixed_sale_rehearsal_depot',true)
       or exists (
         select 1 from jsonb_array_elements(p_lines) as lines(line)
         where coalesce(jsonb_array_length(line->'emptyDecisions'),0) <> 0
       )
    then
      raise exception using errcode='22023',message='Review duplicate drinks.';
    end if;
    perform private.check_mixed_mode_sale_stock(p_business_id,p_lines);
  end if;$new$;
begin
  if current_setting('depotflow.mixed_sale_rehearsal',true) is distinct from 'disposable-writer-fit-v1'
     or to_regprocedure('private.check_mixed_mode_sale_stock(uuid,jsonb)') is null
  then raise exception 'Run the mixed sale code-fit rehearsal only on an isolated fixture'; end if;
  if (length(definition)-length(replace(definition,duplicate_guard,'')))/length(duplicate_guard) <> 1
     or position('private.exact_checkout_per_line_charge' in definition)=0
     or position('v_sale.request_payload is distinct from v_payload' in definition)=0
     or position('insert into public.stock_movements' in definition)=0
  then raise exception 'Existing exact checkout writer does not match the rehearsal contract'; end if;
  execute replace(definition,duplicate_guard,new_guard);
end
$rehearsal$;
commit;
