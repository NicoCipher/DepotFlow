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
  swap('  v_has_shortage boolean := false;', '  v_has_shortage boolean := false;\n  v_complete jsonb;\n  v_complete_line jsonb;\n  v_complete_index integer;');
  swap('  select * into v_sale from public.sales where business_id=p_business_id and request_id=p_request_id;', `  select value->'completeReturnSet',value,ord::integer-1 into v_complete,v_complete_line,v_complete_index
    from jsonb_array_elements(p_lines) with ordinality x(value,ord) where value ? 'completeReturnSet' limit 1;
  if v_complete is not null then
    if jsonb_typeof(v_complete) is distinct from 'object'
       or (select count(*) from jsonb_array_elements(p_lines) x where x ? 'completeReturnSet')<>1
       or coalesce(v_complete_line->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb
       or (v_complete_line->'quantity'->>'crates') is distinct from '1'
       or (v_complete_line->'quantity'->>'fraction') is distinct from '0'
       or (v_complete_line->'quantity'->>'bottles') is distinct from '0'
       or coalesce(v_complete_line->'quantity'->>'eighths','0')<>'0'
       or v_complete_line->>'productId' is distinct from v_complete->>'owedProductId' then
      raise exception 'Use one verified complete return on one full-crate line in this rehearsal.' using errcode='22023';
    end if;
    v_payload:=v_payload||jsonb_build_object('completeReturnSet',v_complete);
  end if;
  select * into v_sale from public.sales where business_id=p_business_id and request_id=p_request_id;`);
  swap('  if v_actual_crates_total<v_settled_crates_total\n    or v_actual_bottles_total<v_settled_bottles_total then',
    `  if v_actual_crates_total < v_settled_crates_total - coalesce((v_complete_line->>'returnedCrates')::int,0)
    or v_actual_bottles_total < v_settled_bottles_total - coalesce((v_complete_line->>'returnedBottles')::int,0) then`);
  swap('  perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);', `  if v_complete is null then
    perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);
  elsif jsonb_array_length(p_lines)>1 then
    perform private.check_business_sale_empty_choices(p_business_id,p_lines-v_complete_index,p_returned_crates,p_returned_bottles);
  elsif jsonb_array_length(p_returned_crates)<>0 or jsonb_array_length(p_returned_bottles)<>0 then
    raise exception 'Ordinary returns need their own sale lines.' using errcode='22023';
  end if;`);
  swap('  if v_total>p_paid then', `  if v_complete is not null then
    perform private.post_single_complete_checkout_return(p_business_id,v_id,p_request_id);
  end if;
  if v_total>p_paid then`);
  return sql;
}
