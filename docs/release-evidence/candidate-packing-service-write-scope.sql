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

create function private.lock_registered_packing_service(p_business uuid,p_refund boolean,p_needs_write boolean)
returns void language plpgsql volatile set search_path='' as $scope$
begin
 perform 1 from private.businesses b join private.business_memberships m on m.business_id=b.id
 where b.id=p_business and b.status='active' and b.legacy_singleton is null
   and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
 for share of b,m;
 if not found then raise exception 'Packing service unavailable' using errcode='42501'; end if;
 perform 1 from private.packing_service_write_gate g
 where g.business_id=p_business and (not p_needs_write or (case when p_refund is true then g.refund_enabled else g.return_enabled end))
 for share of g;
 if not found then raise exception 'Packing service unavailable' using errcode='42501'; end if;
end
$scope$;
revoke all on function private.lock_registered_packing_service(uuid,boolean,boolean) from public,anon,authenticated,service_role;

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

-- Records a closed attempt, not any change to stock, debt or money.
create table private.packing_service_closed_attempts (
 business_id uuid not null references private.businesses(id),
 request_id uuid not null,
 actor_id uuid not null,
 sale_id uuid not null,
 customer_id uuid not null,
 kind text not null check (kind in ('return','refund')),
 target_id uuid not null,
 reviewed_value integer not null check (reviewed_value>0),
 method text,
 closed_at timestamptz not null default clock_timestamp(),
 primary key(business_id,request_id),
 check ((kind='return' and method is null) or
        (kind='refund' and method is not null and method in ('cash','transfer')))
);
alter table private.packing_service_closed_attempts enable row level security;
revoke all on table private.packing_service_closed_attempts from public,anon,authenticated,service_role;

-- Run after validating enrollment and before inspecting committed or closed state.
-- Do not wait on a concurrent write: neither a timeout nor an old snapshot is proof.
create function private.try_lock_packing_service_request(p_business uuid,p_request uuid)
returns void language plpgsql volatile set search_path='' as $request$
begin
 if p_business is null or p_request is null then
   raise exception 'Check packing service request' using errcode='22023';
 end if;
 if current_setting('transaction_isolation') <> 'read committed' then
   raise exception 'Packing service requires a fresh snapshot' using errcode='40001';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('depotflow:packing-service:'||p_business::text||':'||p_request::text,0)) then
   raise exception 'Packing service request is in progress' using errcode='55P03';
 end if;
end
$request$;
revoke all on function private.try_lock_packing_service_request(uuid,uuid) from public,anon,authenticated,service_role;

create function private.assert_packing_service_attempt_open(p_business uuid,p_request uuid)
returns void language plpgsql volatile set search_path='' as $attempt$
begin
 perform private.try_lock_packing_service_request(p_business,p_request);
 if exists (select 1 from private.packing_service_closed_attempts a
  where a.business_id=p_business and a.request_id=p_request)
 then raise exception 'Packing service request was closed' using errcode='55000'; end if;
end
$attempt$;
revoke all on function private.assert_packing_service_attempt_open(uuid,uuid) from public,anon,authenticated,service_role;

create function public.owner_record_registered_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $return$
begin
 perform private.lock_registered_packing_service(p_business,false,true);
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 perform private.assert_packing_service_attempt_open(p_business,p_request);
 if exists (select 1 from private.packing_refund_paid p where p.business_id=p_business and p.payout_request_id=p_request)
 then raise exception 'Packing service request is bound to a refund' using errcode='40001'; end if;
 return private.record_owner_packing_return(p_business,p_request,p_sale,p_customer,p_type,p_qty,p_reviewed);
end
$return$;

create function public.owner_record_registered_packing_refund(
 p_business uuid,p_sale uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $refund$
begin
 perform private.lock_registered_packing_service(p_business,true,true);
 perform private.assert_owner_packing_sale(p_business,p_customer,p_sale);
 perform private.assert_packing_service_attempt_open(p_business,p_request);
 if exists (select 1 from private.owner_packing_returns o where o.business_id=p_business and o.request_id=p_request)
 then raise exception 'Packing service request is bound to a return' using errcode='40001'; end if;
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
