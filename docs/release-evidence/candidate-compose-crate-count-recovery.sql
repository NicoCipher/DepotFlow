-- Candidate only: composition of the original response shape of the two draft
-- recovery methods with the private, dated and immutable receipt projection.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $compose$
declare
 item record;
 fn oid;
 src text;
begin
 for item in select * from (values
  ('public.check_business_empty_crate_count(uuid,uuid)', $read$
  return jsonb_build_object('status','recorded',
    'requestId',v_record.request_id,'businessId',v_record.business_id,
    'crateTypeId',v_record.crate_type_id,'previous',v_record.previous_quantity,
    'quantity',v_record.new_quantity,'businessDate',v_record.business_date);$read$,
    '  return private.project_recorded_crate_count(v_record);'),
  ('public.close_business_empty_crate_count(uuid,uuid)', $close$
    return pg_catalog.jsonb_build_object('status','recorded',
      'requestId',v_count.request_id,'businessId',v_count.business_id,
      'crateTypeId',v_count.crate_type_id,'previous',v_count.previous_quantity,
      'quantity',v_count.new_quantity,'businessDate',v_count.business_date);$close$,
    '    return private.project_recorded_crate_count(v_count);')
 ) x(signature,anchor,replacement)
 loop
  fn:=pg_catalog.to_regprocedure(item.signature);
  if fn is null then raise exception 'Count recovery prerequisite missing: %',item.signature; end if;
  src:=pg_catalog.pg_get_functiondef(fn);
  if src is null or (pg_catalog.length(src)-pg_catalog.length(pg_catalog.replace(src,item.anchor,'')))
      <>pg_catalog.length(item.anchor)
  then raise exception 'Count recovery prerequisite drift: %',item.signature; end if;
  execute pg_catalog.replace(src,item.anchor,item.replacement);
 end loop;
end;
$compose$;
commit;
