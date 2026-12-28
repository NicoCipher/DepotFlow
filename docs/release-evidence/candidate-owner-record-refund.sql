-- Disposable release candidate. These functions record payments; they cannot send money.
begin;
create function public.owner_customer_refunds_due(p_business_id uuid,p_customer_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $due$
declare refunds jsonb;
begin
 if not public.can_view_customer_deposit_returns(p_business_id) or not exists (
   select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
 ) then raise exception 'Refunds unavailable' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('refundKey',r.request_id,'drink',r.product_name,
  'amount',r.amount,'returnedAt',r.created_at,'crates',r.crates,'bottles',r.bottles)
  order by r.created_at,r.request_id),'[]'::jsonb) into refunds from (
   select c.request_id,i.product_name,c.amount,c.created_at,c.crates,c.bottles
   from private.deposit_return_credits c
   join public.sales s on (s.business_id,s.id)=(c.business_id,c.sale_id)
   join public.sale_items i on (i.business_id,i.sale_id,i.product_id)=(c.business_id,c.sale_id,c.product_id)
   where c.business_id=p_business_id and s.customer_id=p_customer_id
    and not exists(select from private.deposit_refund_payout_receipts p
     where p.business_id=c.business_id and p.credit_request_id=c.request_id)
   order by c.created_at,c.request_id limit 21
  ) r;
 return refunds;
end $due$;
revoke all on function public.owner_customer_refunds_due(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_customer_refunds_due(uuid,uuid) to authenticated;

create function public.record_customer_refund_paid(
 p_business_id uuid,p_customer_id uuid,p_refund_key uuid,p_request_id uuid,p_amount integer,
 p_method text,p_transfer_reference text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $paid$
declare result jsonb; payment private.deposit_refund_payout_receipts%rowtype;
begin
 if not public.can_view_customer_deposit_returns(p_business_id) or not exists (
   select from private.deposit_return_credits c
   join public.sales s on (s.business_id,s.id)=(c.business_id,c.sale_id)
   where c.business_id=p_business_id and c.request_id=p_refund_key and s.customer_id=p_customer_id
 ) then raise exception 'Refund unavailable' using errcode='42501'; end if;
 begin
   result:=private.record_owner_deposit_refund_payout(p_business_id,p_refund_key,p_request_id,p_amount,p_method,p_transfer_reference);
   return jsonb_build_object('state','recorded','amount',result->'amount','method',result->'method');
 exception when serialization_failure then
   -- An exact retry gets its stored result above. A different request can
   -- report an already recorded payment, but cannot add or overwrite one.
   select * into payment from private.deposit_refund_payout_receipts p
    where p.business_id=p_business_id and p.credit_request_id=p_refund_key;
   if found then
    return jsonb_build_object('state','already_recorded','amount',payment.amount,'method',payment.method);
   end if;
   raise;
 end;
end $paid$;
revoke all on function public.record_customer_refund_paid(uuid,uuid,uuid,uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.record_customer_refund_paid(uuid,uuid,uuid,uuid,integer,text,text) to authenticated;
commit;
