-- Exercise the credentials/role boundary without using the live Data API.
begin;
select set_config('test.pack_depot','a7300000-0000-4000-9000-000000000001',true);
select set_config('test.pack_owner','a7300000-0000-4000-8000-000000000002',true);
select set_config('test.pack_other','a7300000-0000-4000-8000-000000000003',true);
select set_config('test.pack_sale','a7300000-0000-4000-9000-000000000411',true);
select set_config('test.pack_customer','a7300000-0000-4000-9000-000000000051',true);
select set_config('test.pack_crate', crate_type_id::text,true) from public.products
 where id='a7300000-0000-4000-9000-000000000041' and business_id=current_setting('test.pack_depot')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.pack_owner'),true);
do $fixture$
begin
 begin
  perform public.disposable_packing_options(current_setting('test.pack_depot')::uuid);
  raise exception 'An unarmed fixture returned choices' using errcode='PT001';
 exception when insufficient_privilege then null; end;
end
$fixture$;
reset role;
insert into private.disposable_packing_actor values(current_setting('test.pack_owner')::uuid);
insert into private.packing_checkout_gate(business_id,enabled) values(current_setting('test.pack_depot')::uuid,true);
set local role authenticated;
do $fixture$
declare
 d uuid:=current_setting('test.pack_depot')::uuid;
 c uuid:=current_setting('test.pack_customer')::uuid;
 sale_request uuid:=current_setting('test.pack_sale')::uuid;
 t uuid:=current_setting('test.pack_crate')::uuid;
 selected jsonb:=jsonb_build_array(jsonb_build_object('crateTypeId',t,'quantity',1));
 before_check jsonb;
begin
 if not public.disposable_packing_options(d) @> jsonb_build_array(jsonb_build_object('id',t,'available',1))
   or (public.disposable_packing_review(d,c,selected)->>'customerId')::uuid is distinct from c
 then raise exception 'Signed-in fixture did not reach authorized choices and review'; end if;
 before_check:=public.disposable_packing_check(d,sale_request);
 if not before_check @> '{"status":"saved","packingDeposit":{"amount":1000}}'
 then raise exception 'Signed-in receipt could not be read back'; end if;
 begin
  perform public.disposable_packing_options('a7300000-0000-4000-9000-000000000002');
  raise exception 'Allowed actor read the other depot' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.pack_other'),true);
 begin
  perform public.disposable_packing_check(d,sale_request);
  raise exception 'Other actor saw signed-in receipt' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.disposable_packing_options(uuid)','execute')
  or has_function_privilege('authenticated','private.review_scoped_packing(uuid,uuid,jsonb)','execute')
  or has_table_privilege('authenticated','private.disposable_packing_actor','insert')
 then raise exception 'Fixture granted unrelated read or write access'; end if;
end
$fixture$;
rollback;
