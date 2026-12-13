-- Candidate only. Owner-authenticated, immutable issued quantities and deposit;
-- no request close, stock write, settlement, or public receipt exposure.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create function public.owner_read_registered_packing_receipt(p_business uuid,p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $receipt$
declare
 sale_customer uuid; sale_request uuid;
 paid private.packing_deposit_receipts%rowtype;
 unpaid private.packing_sale_requests%rowtype;
 items jsonb; issued_selection jsonb; amount bigint;
begin
 if not public.can_read_owner_packing_account(p_business) then
   raise exception 'Packing receipt unavailable' using errcode='42501';
 end if;
 select s.customer_id,s.request_id into sale_customer,sale_request
 from public.sales s where s.business_id=p_business and s.id=p_sale;
 if not found then raise exception 'Packing receipt unavailable' using errcode='42501'; end if;
 select * into paid from private.packing_deposit_receipts x where x.business_id=p_business and x.sale_id=p_sale;
 select * into unpaid from private.packing_sale_requests x where x.business_id=p_business and x.sale_id=p_sale;
 items:=private.packing_crates_for_receipt(p_business,p_sale);
 if paid.sale_id is null and unpaid.sale_id is null and items='[]'::jsonb then
   return jsonb_build_object('status','ordinary','saleId',p_sale);
 end if;
 if sale_customer is null or sale_request is null or items='[]'::jsonb
    or (paid.sale_id is null) = (unpaid.sale_id is null)
    or coalesce(paid.customer_id,unpaid.customer_id) is distinct from sale_customer
    or coalesce(paid.request_id,unpaid.request_id) is distinct from sale_request
    or exists (select 1 from private.packing_crate_loans x
        where x.business_id=p_business and x.sale_id=p_sale and x.customer_id is distinct from sale_customer)
 then raise exception 'Saved carry-crate receipt does not match its sale' using errcode='23514'; end if;
 select coalesce(sum((i->>'depositTotal')::bigint),0),
   jsonb_agg(jsonb_build_object('crateTypeId',(i->>'crateTypeId')::uuid,
     'quantity',(i->>'quantity')::int) order by (i->>'crateTypeId')::uuid)
 into amount,issued_selection from jsonb_array_elements(items) i;
 if issued_selection is distinct from coalesce(paid.selection,unpaid.selection) then
    raise exception 'Issued carry crates do not match their receipt' using errcode='23514';
 end if;
 if amount is distinct from coalesce(paid.amount,0)
    or exists (select 1 from jsonb_array_elements(items) i
        where ((i->>'depositPerCrate')::integer > 0) <> (paid.sale_id is not null))
 then raise exception 'Saved carry-crate deposit does not match its receipt' using errcode='23514'; end if;
 return jsonb_build_object('status','packing','saleId',p_sale,'packing',items,'packingDeposit',
  case when paid.sale_id is not null then jsonb_build_object('amount',paid.amount,'method',paid.method,
    'termsRevision',paid.rate_revision) else null end);
end
$receipt$;
revoke all on function public.owner_read_registered_packing_receipt(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_read_registered_packing_receipt(uuid,uuid) to authenticated;
commit;
