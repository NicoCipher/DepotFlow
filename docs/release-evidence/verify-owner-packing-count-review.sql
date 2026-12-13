-- Append before rollback in the scoped full fixture. No hosted data.
do $preview$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 actual jsonb; result jsonb;
 sig constant text:='public.owner_review_registered_packing_count(uuid,uuid)';
 day date:=(now() at time zone 'Africa/Lagos')::date;
begin
 if not has_function_privilege('authenticated',sig,'execute') or has_function_privilege('anon',sig,'execute')
  or has_function_privilege('service_role',sig,'execute')
  or has_table_privilege('authenticated','private.packing_count_review_scope','insert')
 then raise exception 'Unexpected packing Count preview privileges'; end if;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform public.owner_review_registered_packing_count(d,t);
  raise exception 'Unregistered Count preview was exposed' using errcode='PT028';
 exception when insufficient_privilege then null; end;
 insert into private.packing_count_review_scope(business_id,crate_type_id) values(d,t);
 begin
  perform public.owner_review_registered_packing_count(d,t);
  raise exception 'Disabled Count preview was exposed' using errcode='PT028';
 exception when insufficient_privilege then null; end;
 update private.packing_count_review_scope set enabled=true where (business_id,crate_type_id)=(d,t);
 select jsonb_build_object('businessId',d,'crateTypeId',t,'crateName',c.name,
   'ordinary',o.quantity,'packing',p.quantity,'ordinaryRevision',o.packing_count_revision::text,
   'packingRevision',p.packing_count_revision::text,'businessDate',day)
 into strict actual
 from public.empty_crate_stock o join private.packing_bare_crate_stock p using(business_id,crate_type_id)
 join public.crate_types c on (c.business_id,c.id)=(o.business_id,o.crate_type_id)
 where (o.business_id,o.crate_type_id)=(d,t);
 result:=public.owner_review_registered_packing_count(d,t);
 if result is distinct from actual or public.owner_review_registered_packing_count(d,t) is distinct from actual
 then raise exception 'Count review changed or lost the exact split, revisions, or date'; end if;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform public.owner_review_registered_packing_count(d,t);
  raise exception 'Another owner read the Count preview' using errcode='PT028';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform public.owner_review_registered_packing_count(d,'a7300000-0000-4000-9000-000000000032');
  raise exception 'Other crate inherited Count authorization' using errcode='PT028';
 exception when insufficient_privilege then null; end;
 update private.packing_count_review_scope set enabled=false where (business_id,crate_type_id)=(d,t);
 begin
  perform public.owner_review_registered_packing_count(d,t);
  raise exception 'Paused Count preview was exposed' using errcode='PT028';
 exception when insufficient_privilege then null; end;
end;
$preview$;
