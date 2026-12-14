-- Candidate only: confirm committed receipts without retrying the write.
-- An absent row is unknown, not cancelled and not an invitation to retry.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function private.read_closed_packing_service_attempt(
 p_business uuid,p_customer uuid,p_sale uuid,p_request uuid,p_kind text,
 p_target uuid,p_reviewed integer,p_method text
) returns jsonb language plpgsql stable set search_path='' as $read$
declare
 prior private.packing_service_closed_attempts%rowtype;
begin
 select * into prior from private.packing_service_closed_attempts a
 where a.business_id=p_business and a.request_id=p_request and a.actor_id=auth.uid();
 if not found then return jsonb_build_object('status','unknown'); end if;
 if (prior.sale_id,prior.customer_id,prior.kind,prior.target_id,prior.reviewed_value,prior.method)
    is distinct from (p_sale,p_customer,p_kind,p_target,p_reviewed,p_method)
 then raise exception 'Packing service request does not match' using errcode='40001'; end if;
 return jsonb_build_object('status','closed','requestId',p_request);
end
$read$;
revoke all on function private.read_closed_packing_service_attempt(uuid,uuid,uuid,uuid,text,uuid,integer,text)
 from public,anon,authenticated,service_role;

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
 if not found then return private.read_closed_packing_service_attempt(p_business,p_customer,p_sale,p_request,'return',p_type,p_reviewed,null); end if;
 select * into strict event from private.packing_crate_returns e
 where e.business_id=p_business and e.request_id=p_request;
 if (saved.reviewed_outstanding,event.sale_id,event.crate_type_id,event.quantity)
  is distinct from (p_reviewed,p_sale,p_type,p_qty)
 then raise exception 'Packing return does not match saved request' using errcode='40001'; end if;
 return jsonb_build_object('status','recorded','receipt',saved.result);
end
$status$;

create function public.owner_check_registered_packing_refund(
 p_business uuid,p_sale uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text
) returns jsonb language plpgsql stable security definer set search_path='' as $status$
declare
 saved private.packing_refund_paid%rowtype;
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 if p_return is null or p_request is null or p_amount is null or p_amount<1
    or p_method is null or p_method not in ('cash','transfer')
 then raise exception 'Check packing refund reference' using errcode='22023'; end if;
 if not exists (
   select 1 from private.owner_packing_returns o
   join private.packing_crate_returns e using(business_id,request_id)
   join private.packing_crate_loans l using(business_id,sale_id,crate_type_id)
   where e.business_id=p_business and e.request_id=p_return and e.sale_id=p_sale and l.customer_id=p_customer
 ) then raise exception 'Packing refund unavailable' using errcode='42501'; end if;
 select * into saved from private.packing_refund_paid p
 where p.business_id=p_business and p.payout_request_id=p_request and p.actor_id=auth.uid();
 if not found then return private.read_closed_packing_service_attempt(p_business,p_customer,p_sale,p_request,'refund',p_return,p_amount,p_method); end if;
 -- A read compares the request and safe fields, never the bank reference.
 -- The write still validates and binds the reference; this action cannot retry it.
 if (saved.return_request_id,saved.amount,saved.method)
  is distinct from (p_return,p_amount,p_method)
 then raise exception 'Packing refund does not match saved request' using errcode='40001'; end if;
 return jsonb_build_object('status','recorded','receipt',jsonb_build_object(
  'state','owner_recorded','returnId',saved.return_request_id,'payoutId',saved.payout_request_id,
  'amount',saved.amount,'method',saved.method,'recordedAt',saved.recorded_at));
end
$status$;

revoke all on function public.owner_check_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_check_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_check_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_check_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text) to authenticated;
-- Explicit terminal action. The existing status functions remain read-only.
create function public.owner_close_registered_packing_attempt(
 p_business uuid,p_customer uuid,p_sale uuid,p_request uuid,p_kind text,
 p_target uuid,p_reviewed integer,p_method text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $close$
declare
 outcome jsonb;
 prior private.packing_service_closed_attempts%rowtype;
begin
 if p_kind is null or p_kind not in ('return','refund') or p_target is null or p_reviewed is null or p_reviewed<1 or
   (p_kind='return' and p_method is not null) or (p_kind='refund' and (p_method is null or p_method not in ('cash','transfer')))
 then raise exception 'Check packing service details' using errcode='22023'; end if;
 perform private.lock_registered_packing_service(p_business,p_kind='refund',false);
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 perform private.try_lock_packing_service_request(p_business,p_request);

 if p_kind='return' then
   if not exists (select 1 from private.packing_crate_loans l
     where l.business_id=p_business and l.sale_id=p_sale and l.customer_id=p_customer and l.crate_type_id=p_target)
   then raise exception 'Packing return unavailable' using errcode='42501'; end if;
   outcome:=public.owner_check_registered_packing_return(p_business,p_request,p_sale,p_customer,p_target,1,p_reviewed);
 else
   outcome:=public.owner_check_registered_packing_refund(p_business,p_sale,p_customer,p_target,p_request,p_reviewed,p_method);
 end if;
 if outcome->>'status'='recorded' then return outcome; end if;
 -- Never close a request already bound to another operation or owner.
 if exists (select 1 from private.owner_packing_returns o where o.business_id=p_business and o.request_id=p_request)
   or exists (select 1 from private.packing_refund_paid p where p.business_id=p_business and p.payout_request_id=p_request)
 then raise exception 'Packing service request does not match' using errcode='40001'; end if;

 select * into prior from private.packing_service_closed_attempts a
 where a.business_id=p_business and a.request_id=p_request;
 if found then
   if (prior.actor_id,prior.sale_id,prior.customer_id,prior.kind,prior.target_id,prior.reviewed_value,prior.method)
     is distinct from (auth.uid(),p_sale,p_customer,p_kind,p_target,p_reviewed,p_method)
   then raise exception 'Packing service request does not match' using errcode='40001'; end if;
 else
   insert into private.packing_service_closed_attempts(business_id,request_id,actor_id,sale_id,customer_id,kind,target_id,reviewed_value,method)
   values(p_business,p_request,auth.uid(),p_sale,p_customer,p_kind,p_target,p_reviewed,p_method);
 end if;
 return jsonb_build_object('status','closed','requestId',p_request);
end
$close$;
revoke all on function public.owner_close_registered_packing_attempt(uuid,uuid,uuid,uuid,text,uuid,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_close_registered_packing_attempt(uuid,uuid,uuid,uuid,text,uuid,integer,text) to authenticated;
commit;
