-- Disposable fixture only. No production connections or persistent changes.
do $test$
declare
 a constant uuid:=current_setting('test.depot_a')::uuid;
 b constant uuid:=current_setting('test.depot_b')::uuid;
 owner_a constant text:='ab980000-0000-4000-8000-000000000001';
 owner_b constant text:='ab980000-0000-4000-8000-000000000002';
 ac uuid; ac2 uuid; bc uuid; original text; newer text; q jsonb; unchanged jsonb;
 before_stock jsonb; initial_revision bigint; rev bigint;
begin
 perform set_config('request.jwt.claim.sub',owner_a,true);
 ac:=public.create_business_crate_type(a,gen_random_uuid(),'Settings exact type 12','NB',12,'settings-a');
 ac2:=public.create_business_crate_type(a,gen_random_uuid(),'Settings exact type 20','NB',20,'settings-a2');
 perform set_config('request.jwt.claim.sub',owner_b,true);
 bc:=public.create_business_crate_type(b,gen_random_uuid(),'Settings other owner','NB',12,'settings-b');
 begin
  perform public.owner_depot_deposit_price_settings(a);
  raise exception 'Settings leaked across depots';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 q:=public.owner_depot_deposit_price_settings(a);
 if q->'availableCrates' @> jsonb_build_array(jsonb_build_object('id',bc)) then raise exception 'Other depot crate leaked'; end if;
 select x->>'physicalIdentity' into strict original from jsonb_array_elements(q->'availableCrates') x where x->>'id'=ac::text;
 initial_revision:=(q->>'revision')::bigint;
 select jsonb_agg(to_jsonb(s) order by s.business_id,s.product_id) into before_stock from public.stock s where s.business_id in (a,b);
 q:=public.save_depot_deposit_price_setting(a,initial_revision,'crate',ac,original,3200,1100,null);
 rev:=initial_revision+1;
 if not q @> jsonb_build_object('revision',rev,'crates',jsonb_build_array(jsonb_build_object('crateTypeId',ac,'completeAmount',3200,'crateOnlyAmount',1100)))
 then raise exception 'Wrong crate price: %',q; end if;
 begin
  perform public.save_depot_deposit_price_setting(a,initial_revision,'bottle',null,null,null,null,125);
  raise exception 'Older tab overwrote a price';
 exception when serialization_failure then null; end;
 begin
  perform public.save_depot_deposit_price_setting(a,rev,'crate',bc,original,500,500,null);
  raise exception 'Foreign crate accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_depot_deposit_price_setting(a,rev,'bottle',null,null,null,null,0);
  raise exception 'Zero is not a deposit price';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub',owner_b,true);
 begin
  perform public.save_depot_deposit_price_setting(a,rev,'bottle',null,null,null,null,125);
  raise exception 'Other owner overwrote deposit prices';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 q:=public.save_depot_deposit_price_setting(a,rev,'bottle',null,null,null,null,150);
 rev:=rev+1;
 if q->'crates'->0->>'physicalIdentity'<>original or (q->>'bottleAmount')::integer<>150
 then raise exception 'Saving bottle price changed crate terms'; end if;
 select x->>'physicalIdentity' into strict newer from jsonb_array_elements(public.owner_depot_deposit_price_settings(a)->'availableCrates') x where x->>'id'=ac2::text;
 q:=public.save_depot_deposit_price_setting(a,rev,'crate',ac2,newer,4400,1700,null);
 rev:=rev+1;
 -- Seed a historical fingerprint mismatch in the disposable revision only.
 -- Do not bypass or exercise production catalogue-write guards.
 original:=repeat('0',32);
 update private.depot_deposit_term_revisions r
  set crate_terms=(select jsonb_agg(x||jsonb_build_object('physicalIdentity',original))
    from jsonb_array_elements(r.crate_terms) x)
  where r.business_id=a and r.revision=rev;
 q:=public.save_depot_deposit_price_setting(a,rev,'bottle',null,null,null,null,250);
 rev:=rev+1;
 if not q @> '{"packagingChanged":true,"bottleAmount":250}' or
    not q->'crates' @> jsonb_build_array(jsonb_build_object('crateTypeId',ac,'physicalIdentity',original,'completeAmount',3200))
 then raise exception 'Unrelated save reattached a stale rate'; end if;
 begin
  perform public.save_depot_deposit_price_setting(a,rev,'crate',ac,original,500,500,null);
  raise exception 'Outdated configuration accepted';
 exception when object_not_in_prerequisite_state then null; end;
 select x->>'physicalIdentity' into strict newer from jsonb_array_elements(public.owner_depot_deposit_price_settings(a)->'availableCrates') x where x->>'id'=ac::text;
 q:=public.save_depot_deposit_price_setting(a,rev,'crate',ac,newer,3600,null,null);
 rev:=rev+1;
 if not q @> '{"packagingChanged":true}' then raise exception 'A different stale crate was silently accepted'; end if;
 select x->>'physicalIdentity' into strict newer from jsonb_array_elements(public.owner_depot_deposit_price_settings(a)->'availableCrates') x where x->>'id'=ac2::text;
 q:=public.save_depot_deposit_price_setting(a,rev,'crate',ac2,newer,null,null,null);
 rev:=rev+1;
 if q->'crates' @> jsonb_build_array(jsonb_build_object('crateTypeId',ac2)) or not q @> '{"packagingChanged":false}'
 then raise exception 'Clearing did not affect only the selected crate'; end if;
 unchanged:=public.save_depot_deposit_price_setting(a,rev,'crate',ac2,newer,null,null,null);
 if q is distinct from unchanged or not exists(
    select from private.depot_deposit_term_revisions where business_id=a and revision=initial_revision+1 and crate_terms @> '[{"completeAmount":3200}]')
 then raise exception 'Repeat or later edit changed an original price'; end if;
 if before_stock is distinct from (select jsonb_agg(to_jsonb(s) order by s.business_id,s.product_id) from public.stock s where s.business_id in(a,b))
 or exists(select from public.sales where business_id in(a,b))
 or exists(select from private.business_sales_gate where enabled)
 or has_function_privilege('anon','public.owner_depot_deposit_price_settings(uuid)','execute')
 or has_function_privilege('anon','public.save_depot_deposit_price_setting(uuid,bigint,text,uuid,text,integer,integer,integer)','execute')
 then raise exception 'Unauthorized scope or operational change'; end if;
end $test$;
