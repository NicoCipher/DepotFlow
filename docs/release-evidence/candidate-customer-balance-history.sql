-- Read-only display: attach the existing settlement to its original pickup.
-- Install after candidate-linked-empty-pickup-settlement.sql. No data is changed.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create or replace function public.owner_customer_empty_intakes(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $history$
  select case when public.can_record_customer_empty_intake(p_business_id)
    and exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
      and c.archived_at is null)
  then coalesce((select jsonb_agg(
    case when s.id is null then x.receipt else x.receipt || jsonb_build_object(
      'linkedSettlement',jsonb_build_object(
        'saleId',s.id,'receipt',s.receipt_number,'saleVoided',s.receipt_status='voided','bottles',l.bottles
      )
    ) end order by x.recorded_at desc,x.request_id)
    from (select coalesce(a.receipt,r.receipt) as receipt,r.recorded_at,r.request_id
      from private.customer_empty_intake_receipts r
      left join private.customer_agreed_empty_settlements a
        on a.business_id=r.business_id and a.customer_id=r.customer_id and a.request_id=r.request_id
      where r.business_id=p_business_id and r.customer_id=p_customer_id
      order by r.recorded_at desc,r.request_id limit 20) x
    left join private.linked_bottle_settlements l
      on l.business_id=p_business_id and l.customer_id=p_customer_id and l.pickup_id=x.request_id
    left join public.sales s on s.business_id=l.business_id and s.customer_id=l.customer_id and s.id=l.sale_id
  ),'[]'::jsonb) end;
$history$;
revoke all on function public.owner_customer_empty_intakes(uuid,uuid) from public, anon, service_role;
grant execute on function public.owner_customer_empty_intakes(uuid,uuid) to authenticated;
commit;
