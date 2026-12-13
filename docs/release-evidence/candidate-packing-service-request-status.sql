-- Candidate only: confirm committed receipts without retrying the write.
-- An absent row is unknown, not cancelled and not an invitation to retry.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_check_registered_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql stable security definer set search_path='' as $status$
declare
 saved private.owner_packing_returns%rowtype;
 event private.packing_crate_returns%rowtype;
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 if p_request is null or p_type is null or p_qty is null or p_qty<1 or p_reviewed is null or p_reviewed<p_qty
 then raise exception 'Check packing return reference' using errcode='22023'; end if;
 select * into saved from private.owner_packing_returns o
 where o.business_id=p_business and o.request_id=p_request and o.actor_id=auth.uid();
 if not found then return jsonb_build_object('status','unknown'); end if;
 select * into strict event from private.packing_crate_returns e
 where e.business_id=p_business and e.request_id=p_request;
 if (saved.reviewed_outstanding,event.sale_id,event.crate_type_id,event.quantity)
  is distinct from (p_reviewed,p_sale,p_type,p_qty)
 then raise exception 'Packing return does not match saved request' using errcode='40001'; end if;
 return jsonb_build_object('status','recorded','receipt',saved.result);
end
$status$;

create function public.owner_check_registered_packing_refund(
 p_business uuid,p_sale uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql stable security definer set search_path='' as $status$
declare
 saved private.packing_refund_paid%rowtype;
 ref text:=nullif(upper(btrim(p_ref) collate "C"),'');
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 if p_return is null or p_request is null or p_amount is null or p_amount<1
    or p_method is null or p_method not in ('cash','transfer') or (p_method='cash' and ref is not null)
    or (p_method='transfer' and (ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
 then raise exception 'Check packing refund reference' using errcode='22023'; end if;
 if not exists (
   select 1 from private.owner_packing_returns o
   join private.packing_crate_returns e using(business_id,request_id)
   join private.packing_crate_loans l using(business_id,sale_id,crate_type_id)
   where e.business_id=p_business and e.request_id=p_return and e.sale_id=p_sale and l.customer_id=p_customer
 ) then raise exception 'Packing refund unavailable' using errcode='42501'; end if;
 select * into saved from private.packing_refund_paid p
 where p.business_id=p_business and p.payout_request_id=p_request and p.actor_id=auth.uid();
 if not found then return jsonb_build_object('status','unknown'); end if;
 if (saved.return_request_id,saved.amount,saved.method,saved.transfer_reference)
  is distinct from (p_return,p_amount,p_method,ref)
 then raise exception 'Packing refund does not match saved request' using errcode='40001'; end if;
 return jsonb_build_object('status','recorded','receipt',jsonb_build_object(
  'state','owner_recorded','returnId',saved.return_request_id,'payoutId',saved.payout_request_id,
  'amount',saved.amount,'method',saved.method,'recordedAt',saved.recorded_at));
end
$status$;

revoke all on function public.owner_check_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_check_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_check_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_check_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text,text) to authenticated;
commit;
