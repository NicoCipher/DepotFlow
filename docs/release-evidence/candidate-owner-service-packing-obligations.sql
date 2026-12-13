-- Production-shaped candidate only. Do not install as part of #398 merge.
-- These endpoints service exact, already-issued obligations. They do not
-- enroll a depot, create a loan, turn on checkout, or send money.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function private.assert_owner_packing_sale(
 p_business uuid,p_customer uuid,p_sale uuid
) returns void language plpgsql stable set search_path='' as $scope$
begin
 if not exists (
   select 1 from private.business_memberships m
   join private.businesses d on d.id=m.business_id
   join public.sales s on s.business_id=d.id and s.id=p_sale and s.customer_id=p_customer
   join private.packing_crate_loans l on l.business_id=d.id and l.sale_id=s.id and l.customer_id=p_customer
   where d.id=p_business and d.status='active' and d.legacy_singleton is null
     and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
 ) then raise exception 'Packing service unavailable' using errcode='42501'; end if;
end
$scope$;
revoke all on function private.assert_owner_packing_sale(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;

create function public.owner_preview_packing_return(p_business uuid,p_customer uuid,p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $service$
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 return private.preview_owner_packing_return(p_business,p_customer,p_sale);
end
$service$;

create function public.owner_preview_packing_refunds(p_business uuid,p_customer uuid,p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $service$
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 return private.preview_owner_packing_refunds(p_business,p_customer,p_sale);
end
$service$;

create function public.owner_record_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $service$
begin
 -- The private writer checks membership/loan and locks the actual eligible
 -- physical return under the exact request key. No preview authorizes a write.
 return private.record_owner_packing_return(p_business,p_request,p_sale,p_customer,p_type,p_qty,p_reviewed);
end
$service$;

create function public.owner_record_packing_refund(
 p_business uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $service$
begin
 return private.record_packing_refund_paid(p_business,p_customer,p_return,p_request,p_amount,p_method,p_ref);
end
$service$;

revoke all on function public.owner_preview_packing_return(uuid,uuid,uuid),
 public.owner_preview_packing_refunds(uuid,uuid,uuid),
 public.owner_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_preview_packing_return(uuid,uuid,uuid),
 public.owner_preview_packing_refunds(uuid,uuid,uuid),
 public.owner_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)
 to authenticated;
commit;
