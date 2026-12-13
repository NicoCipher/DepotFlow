-- Candidate for authenticated owner review/recovery. Not a deploy migration.
-- Issue and capture of payments are intentionally not exposed in this phase.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_packing_checkout_options(p_business uuid)
returns jsonb language sql stable security definer set search_path='' as $review$
 select private.packing_checkout_options(p_business)
$review$;

create function public.owner_review_packing_checkout(p_business uuid,p_customer uuid,p_selection jsonb)
returns jsonb language sql volatile security definer set search_path='' as $review$
 select private.review_scoped_packing(p_business,p_customer,p_selection)
$review$;

create function public.owner_check_packing_checkout(p_business uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $check$
declare v_result jsonb;
begin
 -- This private check authorizes the owner and binds the depot and request;
 -- unlike issuance, it must work with both checkout gates paused.
 v_result:=private.check_packing_checkout(p_business,p_request);
 if v_result->>'status'='saved' then
   -- An ordinary saved sale is never proof of a saved carry-crate request.
   if jsonb_typeof(v_result->'packing') is distinct from 'array' then
     return jsonb_build_object('status','unknown');
   end if;
   if jsonb_array_length(v_result->'packing')=0 then
     return jsonb_build_object('status','unknown');
   end if;
 end if;
 return v_result;
end
$check$;

revoke all on function public.owner_packing_checkout_options(uuid),
 public.owner_review_packing_checkout(uuid,uuid,jsonb),
 public.owner_check_packing_checkout(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_packing_checkout_options(uuid),
 public.owner_review_packing_checkout(uuid,uuid,jsonb),
 public.owner_check_packing_checkout(uuid,uuid) to authenticated;
commit;
