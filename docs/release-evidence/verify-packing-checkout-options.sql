begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 pk uuid;
 v_options jsonb;
begin
 select crate_type_id into strict pk from public.products
 where business_id=d and id='a7300000-0000-4000-9000-000000000041';
 perform set_config('request.jwt.claim.sub',owner,true);
 if not public.can_use_exact_depot_checkout(d) then raise exception 'Fixture exact checkout must be enabled'; end if;
 if private.packing_checkout_options(d) is distinct from '[]'::jsonb
 then raise exception 'Packing enabled by default'; end if;
 insert into private.packing_checkout_gate(business_id) values(d);
 if private.packing_checkout_options(d) is distinct from '[]'::jsonb
 then raise exception 'Enrolling a depot implicitly enabled packing'; end if;
 update private.packing_checkout_gate set enabled=true where business_id=d;
 v_options:=private.packing_checkout_options(d);
 if jsonb_array_length(v_options)<>1 or not v_options @> jsonb_build_array(jsonb_build_object('id',pk,'available',1))
  then raise exception 'Packing list was not limited to verified bare stock: %',v_options; end if;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.packing_checkout_options(d);
  raise exception 'Wrong owner saw packing stock' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 update private.full_checkout_pilot set enabled=false where singleton;
 if private.packing_checkout_options(d) is distinct from '[]'::jsonb
 or has_function_privilege('authenticated','private.packing_checkout_options(uuid)','execute')
 or has_function_privilege('anon','private.packing_checkout_options(uuid)','execute')
 then raise exception 'Paused depot or client roles can still see options'; end if;
end
$test$;
rollback;
