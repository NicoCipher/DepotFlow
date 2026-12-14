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
-- Normal Sales recovery. Existing checkout request fences are authoritative:
-- a saved ordinary sale is never carry-crate evidence or a reason to close it.
create function public.owner_resolve_registered_packing_checkout(
 p_business uuid,p_request uuid,p_customer uuid,p_selection jsonb,p_close boolean default false
) returns jsonb language plpgsql volatile security definer set search_path='' as $resolve$
declare
 v_status jsonb;
 v_sale uuid;
 v_selection jsonb;
begin
 if p_customer is null or p_close is null then raise exception 'Carry-crate recovery unavailable' using errcode='42501'; end if;
 v_selection:=private.canonical_packing_selection(p_selection);
 -- Locks the shared exact business/request and validates the active owner.
 -- The lock is held through the subsequent close, not only through a preview.
 v_status:=private.check_packing_checkout(p_business,p_request);
 if v_status->>'status'='saved' then
   v_sale:=(v_status->>'saleId')::uuid;
   if exists (select 1 from public.sales s where s.business_id=p_business and s.id=v_sale and s.customer_id=p_customer)
    and (exists (select 1 from private.packing_deposit_receipts r
      where r.business_id=p_business and r.sale_id=v_sale and r.request_id=p_request
        and r.customer_id=p_customer and r.actor_id=auth.uid() and r.selection=v_selection)
      or exists (select 1 from private.packing_sale_requests r
      where r.business_id=p_business and r.sale_id=v_sale and r.request_id=p_request
        and r.customer_id=p_customer and r.selection=v_selection))
   then return v_status; end if;
   return jsonb_build_object('status','unknown','canClose',false);
 end if;
 if not exists(select 1 from private.packing_checkout_gate g where g.business_id=p_business)
   or not exists(select 1 from public.customers c where c.business_id=p_business and c.id=p_customer)
   or exists(select 1 from jsonb_array_elements(v_selection) r
     where not exists(select 1 from public.crate_types t
       where t.business_id=p_business and t.id=(r->>'crateTypeId')::uuid and not t.is_legacy))
 then return jsonb_build_object('status','unknown','canClose',false); end if;
 if v_status->>'status'='closed' then return v_status; end if;
 if v_status->>'status'='unknown' and not p_close
 then return jsonb_build_object('status','unknown','canClose',true); end if;
 if v_status->>'status'='unknown' and p_close then
   v_status:=public.check_business_sale_request(p_business,p_request,true);
   if v_status->>'status'='closed' then return v_status; end if;
 end if;
 return jsonb_build_object('status','unknown','canClose',false);
end
$resolve$;
revoke all on function public.owner_resolve_registered_packing_checkout(uuid,uuid,uuid,jsonb,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_resolve_registered_packing_checkout(uuid,uuid,uuid,jsonb,boolean) to authenticated;
commit;
