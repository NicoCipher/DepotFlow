-- Isolated candidate: record physical return and refund due, never a payout.
begin;
create table private.owner_packing_returns (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null,
 reviewed_outstanding integer not null check (reviewed_outstanding>0),
 result jsonb not null, primary key(business_id,request_id),
 foreign key(business_id,request_id) references private.packing_crate_returns(business_id,request_id)
);
alter table private.owner_packing_returns enable row level security;
revoke all on private.owner_packing_returns from public,anon,authenticated,service_role;
create function private.record_owner_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql volatile set search_path='' as $return$
declare
 v_actor uuid:=auth.uid();
 v_saved private.owner_packing_returns%rowtype;
 v_event private.packing_crate_returns%rowtype;
 v_loan private.packing_crate_loans%rowtype;
 v_result jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business and b.legacy_singleton is null and b.status='active'
  and m.user_id=v_actor and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Packing return unavailable' using errcode='42501'; end if;
 if p_request is null or p_sale is null or p_customer is null or p_type is null
   or p_qty is null or p_qty<1 or p_reviewed is null or p_reviewed<p_qty
 then raise exception 'Check packing crates returned' using errcode='22023'; end if;
 -- Use the physical writer's own request lock, followed by the same loan lock.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('packing-return:'||p_business||':'||p_request,0));
 select * into v_loan from private.packing_crate_loans
 where business_id=p_business and sale_id=p_sale and customer_id=p_customer and crate_type_id=p_type for update;
 if not found then raise exception 'Packing return unavailable' using errcode='42501'; end if;
 select * into v_saved from private.owner_packing_returns where business_id=p_business and request_id=p_request;
 select * into v_event from private.packing_crate_returns where business_id=p_business and request_id=p_request;
 if v_saved.request_id is not null then
  if (v_saved.actor_id,v_saved.reviewed_outstanding,v_event.sale_id,v_event.crate_type_id,v_event.quantity)
   is distinct from (v_actor,p_reviewed,p_sale,p_type,p_qty)
  then raise exception 'Packing return does not match saved request' using errcode='40001'; end if;
  return v_saved.result;
 end if;
 if v_event.request_id is not null then raise exception 'Packing return reference already used' using errcode='40001'; end if;
 if v_loan.issued-v_loan.returned<>p_reviewed
 then raise exception 'Packing crates owed changed. Review the return again.' using errcode='40001'; end if;
 -- A positive refund needs an actual original packing tender, not a price quote.
 if v_loan.deposit_per_crate>0 and not exists (
  select 1 from private.packing_deposit_receipts
  where business_id=p_business and sale_id=p_sale and customer_id=p_customer
 ) then raise exception 'Packing deposit receipt is missing' using errcode='23514'; end if;
 v_event:=private.return_packing_crate(p_business,p_request,p_sale,p_customer,p_type,p_qty);
 v_result:=jsonb_build_object('requestId',p_request,'saleId',p_sale,'crateTypeId',p_type,
  'crateLabel',v_loan.crate_label,'returned',v_event.quantity,'stillOwed',p_reviewed-v_event.quantity,
  'refundDue',v_event.refund_eligible);
 insert into private.owner_packing_returns values(p_business,p_request,v_actor,p_reviewed,v_result);
 return v_result;
end;
$return$;
revoke all on function private.record_owner_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer)
 from public,anon,authenticated,service_role;
-- Exact receipt preview for a selected sale on the owner customer page.
-- Outstanding is observed, not locked; the writer checks it again under lock.
create function private.preview_owner_packing_return(p_business uuid,p_customer uuid,p_sale uuid)
 returns jsonb language plpgsql stable set search_path='' as $preview$
declare
 v_actor uuid:=auth.uid();
begin
 if v_actor is null or not exists(
   select from private.business_memberships m join private.businesses d on d.id=m.business_id
   join public.sales s on s.business_id=d.id and s.id=p_sale and s.customer_id=p_customer
   where d.id=p_business and d.legacy_singleton is null and d.status='active'
    and m.user_id=v_actor and m.status='active' and m.member_kind='owner'
 ) then raise exception 'Packing return unavailable' using errcode='42501'; end if;
 return coalesce((
   select jsonb_agg(jsonb_build_object('crateTypeId',l.crate_type_id,
     'crateLabel',l.crate_label,'outstanding',l.issued-l.returned) order by l.crate_type_id)
   from private.packing_crate_loans l
   where l.business_id=p_business and l.customer_id=p_customer and l.sale_id=p_sale
     and l.issued>l.returned
 ),'[]'::jsonb);
end;
$preview$;
revoke all on function private.preview_owner_packing_return(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
