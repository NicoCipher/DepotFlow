-- Append to the existing ordinary Count recovery fixture, before rollback.
-- Add only synthetic ledger entries to cover the exact same-timestamp cursor.
reset role;
insert into private.business_empty_crate_counts
  (business_id,request_id,actor_id,crate_type_id,expected_quantity,
   previous_quantity,new_quantity,business_date,created_at)
select '89b00000-0000-4000-9000-000000000021',
  ('89b77777-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,
  '89b00000-0000-4000-8000-000000000002',
  '89b00000-0000-4000-9000-000000000031',4,4,5,date '2026-09-01','2026-10-19T14:30:00Z'
from generate_series(1,25) g(n);
update private.business_crate_count_gate set enabled=false where singleton;
do $checks$ declare d uuid:='89b00000-0000-4000-9000-000000000021'; a uuid:='89b00000-0000-4000-8000-000000000002';
 first jsonb; next_page jsonb; remainder jsonb; total int; unique_ids int;
begin
 if has_function_privilege('anon','public.owner_empty_crate_count_activity(uuid,date,timestamptz,uuid)','EXECUTE')
    or has_function_privilege('service_role','public.owner_empty_crate_count_activity(uuid,date,timestamptz,uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.owner_empty_crate_count_activity(uuid,date,timestamptz,uuid)','EXECUTE')
 then raise exception 'Count history grants incorrect'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 if not exists(select from private.business_empty_crate_counts where business_id=d and actor_id=a
  group by business_date,created_at having count(*)>1)
 then raise exception 'Fixture has no equal-date/timestamp tie'; end if;
 first:=public.owner_empty_crate_count_activity(d);
 if jsonb_array_length(first->'events')<>20 or first->'next'='null'::jsonb
 then raise exception 'Fixture did not exercise pagination with the gate off: %',jsonb_array_length(first->'events'); end if;
 next_page:=public.owner_empty_crate_count_activity(d,(first->'next'->>'businessDate')::date,
  (first->'next'->>'recordedAt')::timestamptz,(first->'next'->>'requestId')::uuid);
 select count(*),count(distinct v->>'requestId') into total,unique_ids
 from jsonb_array_elements((first->'events')||(next_page->'events')) v;
 if total<>unique_ids or (next_page->'next')<>'null'::jsonb or total<>(select count(*) from private.business_empty_crate_counts where business_id=d and actor_id=a)
 then raise exception 'Pagination skipped or duplicated a saved count'; end if;
 if exists(select from jsonb_array_elements((first->'events')||(next_page->'events')) v
  left join private.business_empty_crate_counts c on c.business_id=d and c.actor_id=a and c.request_id=(v->>'requestId')::uuid
  where c.request_id is null or (v->>'businessDate')::date<>c.business_date or (v->>'recordedAt')::timestamptz<>c.created_at
   or (v->>'quantity')::int<>c.new_quantity or (v->>'difference')::int<>c.new_quantity-c.previous_quantity
   or (v->>'crateTypeId')::uuid<>c.crate_type_id or v->>'kind'<>'ordinary_crate_count'
   or v ?| array['actorId','customerId','totalPhysical','reservedPacking'])
 then raise exception 'Stored business date, exact crate or ordinary variance was lost'; end if;
 begin perform public.owner_empty_crate_count_activity(d,'infinity'::date,now(),a); raise exception 'infinite cursor accepted';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.owner_empty_crate_count_activity(d); raise exception 'Expired identity got Count Activity';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin perform public.owner_empty_crate_count_activity(d,current_date); raise exception 'partial cursor accepted';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','89b00000-0000-4000-8000-000000000003',true);
 begin perform public.owner_empty_crate_count_activity(d); raise exception 'Other actor got Count Activity';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 update private.business_memberships set status='disabled' where business_id=d and user_id=a;
 begin perform public.owner_empty_crate_count_activity(d); raise exception 'Revoked actor got Count Activity';
 exception when insufficient_privilege then null; end;
end $checks$;
