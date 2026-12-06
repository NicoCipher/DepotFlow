-- This test runs only inside the disposable two-owner fixture transaction.
do $terms$
declare
 a constant uuid:=current_setting('test.depot_a')::uuid;
 b constant uuid:=current_setting('test.depot_b')::uuid;
 owner_a constant text:='ab980000-0000-4000-8000-000000000001';
 owner_b constant text:='ab980000-0000-4000-8000-000000000002';
 crate_a uuid; crate_b uuid; q jsonb; terms_a jsonb; terms_b jsonb;
 stock_before jsonb;
begin
 select jsonb_agg(jsonb_build_array(product_id,total_bottles) order by product_id) into stock_before
   from public.stock where business_id in (a,b);
 perform set_config('request.jwt.claim.sub',owner_a,true);
 if not private.owner_depot_deposit_terms(a) @>
  '{"revision":0,"bottleAmount":null,"crates":[],"packagingChanged":false}'
 then raise exception 'A new depot inherited a rate'; end if;
 crate_a:=public.create_business_crate_type(a,gen_random_uuid(),'Test A exact crate','NB',12,'fixture-terms-a');
 perform set_config('request.jwt.claim.sub',owner_b,true);
 crate_b:=public.create_business_crate_type(b,gen_random_uuid(),'Test B exact crate','NB',12,'fixture-terms-b');
 terms_a:=jsonb_build_array(jsonb_build_object('crateTypeId',crate_a,'completeAmount',2400,'crateOnlyAmount',1000));
 terms_b:=jsonb_build_array(jsonb_build_object('crateTypeId',crate_b,'completeAmount',2600,'crateOnlyAmount',1200));
 q:=private.save_owner_depot_deposit_terms(b,0,150,terms_b);
 if not q @> '{"revision":1,"bottleAmount":150,"crates":[{"pockets":12,"completeAmount":2600}]}'
 then raise exception 'Incorrect depot B terms: %',q; end if;
 begin
  perform private.owner_depot_deposit_terms(a);
  raise exception 'Cross-depot read was accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform private.save_owner_depot_deposit_terms(a,0,150,terms_b);
  raise exception 'Cross-depot write was accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 begin
  perform private.save_owner_depot_deposit_terms(a,0,100,terms_b);
  raise exception 'Foreign crate was accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.save_owner_depot_deposit_terms(a,0,100,terms_a||terms_a);
  raise exception 'Duplicate crate was accepted';
 exception when invalid_parameter_value then null; end;
 q:=private.save_owner_depot_deposit_terms(a,0,100,terms_a);
 if not q @> '{"revision":1,"bottleAmount":100,"crates":[{"pockets":12,"completeAmount":2400}]}'
 then raise exception 'Incorrect depot A terms: %',q; end if;
 begin
  perform private.save_owner_depot_deposit_terms(a,0,500,terms_a);
  raise exception 'Stale rate overwrite was accepted';
 exception when serialization_failure then null; end;
 if private.owner_depot_deposit_terms(a) is distinct from q then raise exception 'Stale call altered rates'; end if;
 q:=private.save_owner_depot_deposit_terms(a,1,null,'[]'::jsonb);
 if not q @> '{"revision":2,"bottleAmount":null,"crates":[]}'
 or not exists(select from private.depot_deposit_term_revisions where business_id=a and revision=1 and bottle_amount=100)
 then raise exception 'Clearing terms changed their prior audit revision'; end if;
 if stock_before is distinct from (select jsonb_agg(jsonb_build_array(product_id,total_bottles) order by product_id)
    from public.stock where business_id in (a,b))
 or exists(select from public.sales where business_id in (a,b))
 or exists(select from private.business_sales_gate where enabled)
 or has_function_privilege('authenticated','private.save_owner_depot_deposit_terms(uuid,bigint,integer,jsonb)','execute')
 then raise exception 'Rate setup affected stock, access or checkout'; end if;
end $terms$;
