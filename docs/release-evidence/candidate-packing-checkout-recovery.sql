-- Private read-only candidate. Uses the existing authorized sale status
-- check without closing an unknown request or executing another checkout.
begin;
create function private.check_packing_checkout(p_business uuid,p_request uuid)
returns jsonb language plpgsql volatile set search_path=''
as $recover$
declare
  v_status jsonb;
  v_sale uuid;
  v_paid private.packing_deposit_receipts%rowtype;
  v_unpaid private.packing_sale_requests%rowtype;
  v_items jsonb;
  v_tenders jsonb;
begin
  -- This performs the existing owner/depot check and serializes against
  -- the original writer. A paused depot can still recover a posted receipt.
  v_status := public.check_business_deposit_sale_request(p_business,p_request,false);
  if v_status->>'status' is distinct from 'saved' then return v_status; end if;
  v_sale := (v_status->>'saleId')::uuid;
  select * into v_paid from private.packing_deposit_receipts
    where business_id=p_business and request_id=p_request;
  select * into v_unpaid from private.packing_sale_requests
    where business_id=p_business and request_id=p_request;
  if v_paid.sale_id is null and v_unpaid.sale_id is null then return v_status; end if;
  if (v_paid.sale_id is not null and v_unpaid.sale_id is not null)
    or (v_paid.sale_id is not null and v_paid.sale_id is distinct from v_sale)
    or (v_unpaid.sale_id is not null and v_unpaid.sale_id is distinct from v_sale)
  then raise exception 'Packing receipt does not match the saved sale' using errcode='23514'; end if;
  v_status := private.with_packing_ordinary_deposit_proof(p_business,p_request,v_sale,v_status);
  v_items := private.packing_crates_for_receipt(p_business,v_sale);
  if v_items='[]'::jsonb then
    raise exception 'Saved packing receipt has no issued crates' using errcode='23514';
  end if;
  select jsonb_agg(jsonb_build_object('method',method,'amount',sale_amount) order by method)
    into v_tenders from public.sale_tender_legs where sale_id=v_sale and sale_amount>0;
  if v_tenders is not null then
    v_status := v_status || jsonb_build_object('tenders',v_tenders);
  end if;
  if v_paid.sale_id is not null then
    return v_status || jsonb_build_object('packing',v_items,'packingDeposit',jsonb_build_object(
      'amount',v_paid.amount,'method',v_paid.method,'termsRevision',v_paid.rate_revision));
  end if;
  return v_status || jsonb_build_object('packing',v_items);
end;
$recover$;
revoke all on function private.check_packing_checkout(uuid,uuid)
  from public,anon,authenticated,service_role;
commit;
