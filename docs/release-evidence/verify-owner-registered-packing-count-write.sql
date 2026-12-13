do $scope_probe$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 t constant uuid:='a7300000-0000-4000-9000-000000000031';
 a constant text:='a7300000-0000-4000-8000-000000000002';
 request uuid:=gen_random_uuid();
 day date:=(now() at time zone 'Africa/Lagos')::date;
 ordinary integer; packing integer; orv text; prv text;
 receipt jsonb;
begin
 perform set_config('request.jwt.claim.sub',a,true);
 update private.business_crate_count_gate set enabled=false where singleton;
 update private.packing_count_review_scope set enabled=true,write_enabled=false where (business_id,crate_type_id)=(d,t);
 if public.owner_registered_packing_count_access(d,t) is distinct from 'read'
  or has_function_privilege('anon','public.owner_registered_packing_count_access(uuid,uuid)','execute')
  or has_function_privilege('service_role','public.owner_registered_packing_count_access(uuid,uuid)','execute')
 then raise exception 'Count read marker unavailable or unintended role grant'; end if;
 select o.quantity,p.quantity,o.packing_count_revision::text,p.packing_count_revision::text
 into strict ordinary,packing,orv,prv
 from public.empty_crate_stock o join private.packing_bare_crate_stock p using(business_id,crate_type_id)
 where (o.business_id,o.crate_type_id)=(d,t);
 begin
  perform public.owner_save_registered_packing_count(d,request,t,day,ordinary+packing+1,ordinary,orv,packing,prv);
  raise exception 'Disabled writer accepted Count' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 update private.packing_count_review_scope set write_enabled=true where (business_id,crate_type_id)=(d,t);
 if public.owner_registered_packing_count_access(d,t) is distinct from 'write' then
  raise exception 'Count write marker unavailable'; end if;
 if has_table_privilege('authenticated','private.combined_crate_count_context','insert')
  or has_table_privilege('authenticated','private.packing_count_review_scope','update')
  or has_function_privilege('anon','public.owner_save_registered_packing_count(uuid,uuid,uuid,date,integer,integer,text,integer,text)','execute')
 then raise exception 'Unintended Count privileges'; end if;
 begin
  perform public.owner_save_registered_packing_count(d,request,'a7300000-0000-4000-9000-000000000032',day,ordinary+packing+1,ordinary,orv,packing,prv);
  raise exception 'Another type inherited scoped Count authorization' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.owner_save_registered_packing_count(d,request,t,day,ordinary+packing+1,ordinary,orv,packing,prv);
  raise exception 'Another owner inherited scoped Count authorization' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 begin
  perform public.owner_registered_packing_count_access(d,t);
  raise exception 'Another owner could see Count access' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a,true);
 begin
  perform public.owner_registered_packing_count_access(d,'a7300000-0000-4000-9000-000000000032');
  raise exception 'Another crate type could see Count access' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 begin
  perform public.count_business_empty_crates(d,gen_random_uuid(),t,ordinary+1,ordinary,day);
  raise exception 'Direct ordinary writer escaped broad pause' using errcode='PT029';
 exception when insufficient_privilege then null; end;
 receipt:=public.owner_save_registered_packing_count(d,request,t,day,ordinary+packing+1,ordinary,orv,packing,prv);
 if receipt is distinct from public.owner_save_registered_packing_count(d,request,t,day,ordinary+packing+1,ordinary,orv,packing,prv)
  or (receipt->>'status',receipt->>'businessDate') is distinct from ('recorded',day::text)
  or (select quantity from public.empty_crate_stock where (business_id,crate_type_id)=(d,t))<>ordinary+1
  or (select quantity from private.packing_bare_crate_stock where (business_id,crate_type_id)=(d,t))<>packing
  or (select count(*) from private.business_empty_crate_counts where (business_id,request_id)=(d,request))<>1
  or exists(select from private.business_crate_count_gate where enabled)
  or exists(select from private.combined_crate_count_context)
 then raise exception 'Scoped Count lost date, split, replay, or scope'; end if;
 update private.packing_count_review_scope set enabled=false,write_enabled=false where (business_id,crate_type_id)=(d,t);
 if public.owner_registered_packing_count_access(d,t) is distinct from 'paused'
  or public.check_business_empty_crate_count(d,request) is distinct from receipt then
  raise exception 'Pause hid Count receipt'; end if;
end;
$scope_probe$;
