-- Use the existing two invited owners' posted opening fixtures.
do $handoff$
declare
 a constant uuid:=current_setting('test.depot_a')::uuid;
 b constant uuid:=current_setting('test.depot_b')::uuid;
 owner constant uuid:='ab980000-0000-4000-8000-000000000001';
 outsider constant uuid:='ab980000-0000-4000-8000-000000000002';
 req constant uuid:='ab980000-0000-4000-9000-000000000451';
 preview jsonb; snapshot jsonb;
begin
 if has_function_privilege('authenticated','private.activate_reviewed_depot_pilot(uuid,uuid)','EXECUTE')
 or has_function_privilege('service_role','private.activate_reviewed_depot_pilot(uuid,uuid)','EXECUTE')
 or has_table_privilege('authenticated','private.depot_pilot_opening_activations','INSERT')
 then raise exception 'App roles can activate a depot'; end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin
  perform public.review_depot_pilot_opening(a);
  raise exception 'Owner read a neighboring depot';
 exception when insufficient_privilege then null; end;
 if (public.review_depot_pilot_opening(b)->>'countsMatch')::boolean then
  raise exception 'Missing empty handoff looked ready';
 end if;
 perform set_config('request.jwt.claim.sub',owner::text,true);
 preview:=public.review_depot_pilot_opening(a);
 if not preview @> '{"countsMatch":true,"checkedZero":1}' or jsonb_array_length(preview->'held')<>4
 or jsonb_array_length(preview->'exactEmpties')<>2 or preview::text like '%"resource"%'
 then raise exception 'Owner review omitted opening facts or exposed identifiers: %',preview; end if;
 begin
  perform public.review_depot_pilot_opening(a,req,preview->>'reviewToken',true,false);
  raise exception 'Held empties were treated as approved without consent';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.activate_reviewed_depot_pilot(a,req);
  raise exception 'Activation passed before owner review';
 exception when insufficient_privilege then null; end;
 if not public.review_depot_pilot_opening(a,req,preview->>'reviewToken',true,true) @> '{"state":"saved","replayed":false}'
 or not public.review_depot_pilot_opening(a,req,preview->>'reviewToken',true,true) @> '{"state":"saved","replayed":true}'
 then raise exception 'Owner review did not save idempotently'; end if;
 if public.can_record_business_sale(a) or (select status from private.businesses where id=a)<>'setup'
 then raise exception 'Owner review changed live status'; end if;
 update private.full_checkout_pilot set business_id=a,enabled=false where singleton;
 -- Make the held record drift then roll the probe back. Same total or same
 -- inspection is not enough when an individual saved line changed.
 begin
  update private.owner_opening_return_reserve set observed_quantity=observed_quantity+1
   where business_id=a and source_key='complete:nb';
  perform private.activate_reviewed_depot_pilot(a,req);
  raise exception 'Activation accepted stale attestation';
 exception when serialization_failure then null; end;
 snapshot:=private.depot_pilot_review_snapshot(a);
 perform private.activate_reviewed_depot_pilot(a,req);
 if (select status from private.businesses where id=a)<>'active'
 or (select status from private.businesses where id=b)<>'setup'
 or public.can_record_business_sale(a) or public.can_record_business_customer_payment(a)
 or (select enabled from private.full_checkout_pilot where singleton)
 or (select sum(total_bottles) from public.stock where business_id=a)<>15
 or private.depot_pilot_review_snapshot(a) is distinct from snapshot
 or exists(select from public.sales where business_id in(a,b))
 then raise exception 'Opening handoff changed stock, permissions or another depot'; end if;
end $handoff$;
