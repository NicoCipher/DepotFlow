// Disposable rehearsal transformer. Never apply its output to a hosted database.
// The current app/pilot release does not use this transformer.
export function wireSingleReturnForRehearsal(source) {
  const header='CREATE OR REPLACE FUNCTION private.save_business_sale_v2(';
  const start=source.indexOf(header);
  if(start<0) throw new Error('Missing original writer');
  let sql=source.slice(start).split('end $function$;',1)[0]+'end $function$;';
  const swap=(anchor,replacement)=>{
    if(sql.split(anchor).length!==2) throw new Error('Writer changed at '+anchor);
    sql=sql.replace(anchor,replacement);
  };
  swap('  v_has_shortage boolean := false;', '  v_has_shortage boolean := false;\n  v_complete jsonb;');
  swap('  perform pg_catalog.pg_advisory_xact_lock(', `  select value->'completeReturnSet' into v_complete
    from jsonb_array_elements(p_lines) x(value) where value ? 'completeReturnSet' limit 1;
  if v_complete is not null then
    if jsonb_typeof(v_complete) is distinct from 'object'
       or jsonb_array_length(p_lines)<>1
       or jsonb_array_length(p_returned_crates)<>0 or jsonb_array_length(p_returned_bottles)<>0
       or coalesce(p_lines->0->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb
       or (p_lines->0->'quantity'->>'crates') is distinct from '1'
       or (p_lines->0->'quantity'->>'fraction') is distinct from '0'
       or (p_lines->0->'quantity'->>'bottles') is distinct from '0'
       or coalesce(p_lines->0->'quantity'->>'eighths','0')<>'0'
       or p_lines->0->>'productId' is distinct from v_complete->>'owedProductId' then
      raise exception 'Use one verified complete return on one full-crate sale in this rehearsal.' using errcode='22023';
    end if;
    v_payload:=v_payload||jsonb_build_object('completeReturnSet',v_complete);
  end if;
  perform pg_catalog.pg_advisory_xact_lock(`);
  swap('  if v_actual_crates_total<v_settled_crates_total\n    or v_actual_bottles_total<v_settled_bottles_total then',
    '  if v_complete is null and (v_actual_crates_total<v_settled_crates_total\n    or v_actual_bottles_total<v_settled_bottles_total) then');
  swap('  perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);', `  if v_complete is null then
    perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);
  end if;`);
  swap('  if v_total>p_paid then', `  if v_complete is not null then
    perform private.post_single_complete_checkout_return(p_business_id,v_id,p_request_id);
  end if;
  if v_total>p_paid then`);
  return sql;
}
