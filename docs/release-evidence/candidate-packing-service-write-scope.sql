-- Candidate only. No depot is enrolled here. Read-only servicing is unaffected.
-- Return and refund recording are separately gateable and independent of new issue.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.packing_service_write_gate (
 business_id uuid primary key references private.businesses(id),
 return_enabled boolean not null default false,
 refund_enabled boolean not null default false
);
alter table private.packing_service_write_gate enable row level security;
revoke all on table private.packing_service_write_gate from public,anon,authenticated,service_role;

create function private.lock_registered_packing_service(p_business uuid,p_refund boolean)
returns void language plpgsql volatile set search_path='' as $scope$
begin
 perform 1 from private.businesses b join private.business_memberships m on m.business_id=b.id
 where b.id=p_business and b.status='active' and b.legacy_singleton is null
   and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
 for share of b,m;
 if not found then raise exception 'Packing service unavailable' using errcode='42501'; end if;
 perform 1 from private.packing_service_write_gate g
 where g.business_id=p_business and (case when p_refund is true then g.refund_enabled else g.return_enabled end)
 for share of g;
 if not found then raise exception 'Packing service unavailable' using errcode='42501'; end if;
end
$scope$;
revoke all on function private.lock_registered_packing_service(uuid,boolean) from public,anon,authenticated,service_role;

-- Presentation only; writers still acquire locks and recheck at the moment of saving.
create function public.owner_read_registered_packing_service(p_business uuid,p_customer uuid,p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $capability$
declare
 can_return boolean;
 can_refund boolean;
begin
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 select g.return_enabled,g.refund_enabled into can_return,can_refund
 from private.packing_service_write_gate g where g.business_id=p_business;
 return jsonb_build_object('returns',coalesce(can_return,false),'refunds',coalesce(can_refund,false));
end
$capability$;
revoke all on function public.owner_read_registered_packing_service(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_read_registered_packing_service(uuid,uuid,uuid) to authenticated;

create function public.owner_record_registered_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $return$
begin
 perform private.lock_registered_packing_service(p_business,false);
 return private.record_owner_packing_return(p_business,p_request,p_sale,p_customer,p_type,p_qty,p_reviewed);
end
$return$;

create function public.owner_record_registered_packing_refund(
 p_business uuid,p_sale uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $refund$
begin
 perform private.lock_registered_packing_service(p_business,true);
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 if not exists (
   select 1 from private.owner_packing_returns o
   join private.packing_crate_returns r on r.business_id=o.business_id and r.request_id=o.request_id
   join private.packing_crate_loans l on l.business_id=r.business_id and l.sale_id=r.sale_id and l.crate_type_id=r.crate_type_id
   where r.business_id=p_business and r.request_id=p_return and l.customer_id=p_customer and r.sale_id=p_sale)
 then raise exception 'Packing refund unavailable' using errcode='42501'; end if;
 return private.record_packing_refund_paid(p_business,p_customer,p_return,p_request,p_amount,p_method,p_ref);
end
$refund$;

revoke all on function public.owner_record_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
  public.owner_record_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.owner_record_registered_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
  public.owner_record_registered_packing_refund(uuid,uuid,uuid,uuid,uuid,integer,text,text) to authenticated;
-- Do not leave the prior rehearsal-facing adapters as an alternate entry.
revoke all on function public.owner_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.owner_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text) from public,anon,authenticated,service_role;
commit;
