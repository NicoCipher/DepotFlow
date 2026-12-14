-- Full-schema rollback-only assertion. Append immediately before the final
-- rollback of verify-packing-scoped-v4.sql after installing exact #403
-- check/close and the candidate composition. Never run against live stock.
do $recovery_contract$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 saved constant uuid:='a7300000-0000-4000-9000-000000000409';
 canceled constant uuid:='a7300000-0000-4000-9000-000000000415';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 day date:=(now() at time zone 'Africa/Lagos')::date;
 o integer; pr integer; orv bigint; prv bigint;
 answer jsonb; readback jsonb;
begin
 perform set_config('request.jwt.claim.sub',owner,true);
 answer:=public.close_business_empty_crate_count(d,saved);
 readback:=public.check_business_empty_crate_count(d,saved);
 if answer is distinct from readback or not answer @> '{"status":"recorded","quantity":2,"totalPhysical":3,"reservedPacking":1}'
  or answer->>'businessDate' is distinct from day::text
  or exists(select from private.business_empty_crate_count_fences where business_id=d and request_id=saved)
 then raise exception 'Saving first must reconcile to the same immutable dated receipt'; end if;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform public.check_business_empty_crate_count(d,saved);
  raise exception 'Other owner read saved count' using errcode='PT024';
 exception when insufficient_privilege then null; end;
 begin
  perform public.close_business_empty_crate_count(d,saved);
  raise exception 'Other owner could close or inspect count' using errcode='PT024';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 select quantity,packing_count_revision into strict o,orv from public.empty_crate_stock where business_id=d and crate_type_id=t;
 select quantity,packing_count_revision into strict pr,prv from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 if not public.close_business_empty_crate_count(d,canceled) @> '{"status":"closed"}'
 then raise exception 'Missing explicit cancellation receipt'; end if;
 begin
  perform private.count_physical_crates_with_packing(d,canceled,t,day,77,o,orv,pr,prv);
  raise exception 'Closed count changed stock' using errcode='PT024';
 exception when check_violation then
  if sqlerrm<>'This empty-crate count was closed and cannot be saved' then raise; end if;
 end;
 if not exists(select from public.empty_crate_stock where (business_id,crate_type_id,quantity,packing_count_revision)=(d,t,o,orv))
  or not exists(select from private.packing_bare_crate_stock where (business_id,crate_type_id,quantity,packing_count_revision)=(d,t,pr,prv))
  or exists(select from private.business_empty_crate_counts where business_id=d and request_id=canceled)
  or exists(select from private.combined_physical_crate_counts where business_id=d and request_id=canceled)
  or exists(select from private.combined_crate_count_context)
 then raise exception 'Closed request left a stock, receipt, or nested-authority effect'; end if;
end;
$recovery_contract$;
