-- Link a later recorded sale to a pickup already recorded by agreement.
-- No second return, stock entry, payment, or sale mutation is created.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create table private.linked_bottle_settlements (
  business_id uuid not null,
  sale_id uuid not null,
  pickup_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null references auth.users(id) on delete restrict,
  bottles jsonb not null,
  reason text not null check(length(btrim(reason)) between 8 and 240),
  recorded_at timestamptz not null default now(),
  primary key(business_id,sale_id),
  unique(business_id,pickup_id),
  foreign key(business_id,pickup_id) references private.customer_agreed_empty_settlements(business_id,request_id),
  foreign key(business_id,customer_id) references public.customers(business_id,id)
);
alter table private.linked_bottle_settlements enable row level security;
revoke all on private.linked_bottle_settlements from public,anon,authenticated,service_role;

create function private.preview_linked_bottle_settlement(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $body$
  with permitted as (
    select c.id from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
      and c.archived_at is null and public.can_record_customer_empty_intake(p_business_id)
  ), pickup as (
    select a.request_id,a.recorded_at,r.business_date
    from private.customer_agreed_empty_settlements a join private.customer_empty_intake_receipts r
      on r.business_id=a.business_id and r.request_id=a.request_id
    join permitted p on p.id=a.customer_id
    where a.business_id=p_business_id
    order by a.recorded_at desc,a.request_id limit 1
  ), sale as (
    select s.id,s.receipt_number,s.business_date
    from public.sales s join permitted p on p.id=s.customer_id cross join pickup a
    where s.business_id=p_business_id and s.receipt_status='valid' and s.created_at>a.recorded_at
      and not exists(select from public.sales z where z.business_id=s.business_id and z.customer_id=s.customer_id
        and z.created_at>a.recorded_at and z.id<>s.id and z.receipt_status is distinct from 'voided')
      and not exists(select from private.customer_empty_intake_receipts z
        where z.business_id=s.business_id and z.customer_id=s.customer_id and z.recorded_at>a.recorded_at)
  ), lines as (
    select i.bottle_type,i.returnable_bottles_out,i.bottles_returned,i.crates_out
    from public.sale_items i join sale s on s.id=i.sale_id where i.business_id=p_business_id
  ), amounts as (
    select bottle_type,sum(returnable_bottles_out-bottles_returned) as quantity from lines
      where returnable_bottles_out>bottles_returned group by bottle_type
  ), snapshot as (
    select jsonb_agg(jsonb_build_object('name',bottle_type,'quantity',quantity) order by bottle_type) as bottles from amounts
  )
  select case
    when done.sale_id is not null then jsonb_build_object('saved',true,'receipt',s.receipt_number,'bottles',done.bottles)
    when private.allows_customer_empty_agreement(p_business_id,p_customer_id)
      and a.bottles is not null
      and not exists(select from lines where crates_out<>0 or
        (returnable_bottles_out>bottles_returned and nullif(btrim(bottle_type),'') is null))
      and not exists(select from private.linked_bottle_settlements l where l.business_id=p_business_id and l.pickup_id=p.request_id)
      and private.customer_empty_agreement_balance(p_business_id,p_customer_id)
        = jsonb_build_object('bottles',a.bottles,'crates','[]'::jsonb)
    then jsonb_build_object('saved',false,'saleId',s.id,'pickupId',p.request_id,'receipt',s.receipt_number,
      'pickupDate',p.business_date,'bottles',a.bottles)
    end
  from sale s cross join pickup p cross join snapshot a
  left join private.linked_bottle_settlements done on done.business_id=p_business_id and done.sale_id=s.id and done.pickup_id=p.request_id;
$body$;

create function private.record_linked_bottle_settlement(p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_pickup_id uuid,p_bottles jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare actor uuid:=auth.uid();
  snapshot jsonb;
  saved private.linked_bottle_settlements%rowtype;
  item jsonb;
  removed integer;
begin
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'Depot unavailable' using errcode='42501'; end if;
  if p_sale_id is null or p_pickup_id is null or p_reason is null or length(btrim(p_reason)) not between 8 and 240
      or p_bottles is null or jsonb_typeof(p_bottles)<>'array' or octet_length(p_bottles::text)>16000 then
    raise exception 'Review the sale, pickup and reason' using errcode='22023';
  end if;
  perform 1 from public.customers where business_id=p_business_id and id=p_customer_id and archived_at is null for update;
  if not found then raise exception 'Customer unavailable' using errcode='42501'; end if;
  select * into saved from private.linked_bottle_settlements where business_id=p_business_id and sale_id=p_sale_id;
  if found then
    if saved.customer_id is distinct from p_customer_id or saved.pickup_id is distinct from p_pickup_id
      or saved.bottles is distinct from p_bottles or saved.reason is distinct from btrim(p_reason) then
      raise exception 'Sale already settled differently' using errcode='22023';
    end if;
    return jsonb_build_object('saved',true);
  end if;
  perform 1 from public.sales where id=p_sale_id and business_id=p_business_id and customer_id=p_customer_id and receipt_status='valid' for share;
  if not found then raise exception 'Sale unavailable' using errcode='42501'; end if;
  perform 1 from public.bottle_obligations where business_id=p_business_id and customer_id=p_customer_id order by bottle_type for update;
  perform 1 from public.crate_obligations where business_id=p_business_id and customer_id=p_customer_id order by crate_type_id for update;
  snapshot := private.preview_linked_bottle_settlement(p_business_id,p_customer_id);
  if snapshot->>'saved' is distinct from 'false' or snapshot->>'saleId' is distinct from p_sale_id::text
    or snapshot->>'pickupId' is distinct from p_pickup_id::text or snapshot->'bottles' is distinct from p_bottles then
    raise exception 'The sale or empties balance changed' using errcode='40001';
  end if;
  insert into private.linked_bottle_settlements(business_id,sale_id,pickup_id,customer_id,actor_id,bottles,reason)
    values(p_business_id,p_sale_id,p_pickup_id,p_customer_id,actor,p_bottles,btrim(p_reason));
  for item in select value from jsonb_array_elements(p_bottles) loop
    insert into private.customer_empty_intake_bottle_context values
      (txid_current(),actor,p_business_id,p_customer_id,item->>'name',(item->>'quantity')::integer);
    update public.bottle_obligations set quantity=0
      where business_id=p_business_id and customer_id=p_customer_id and bottle_type=item->>'name'
      and quantity=(item->>'quantity')::integer;
    get diagnostics removed=row_count;
    if removed<>1 then raise exception 'Bottle balance changed' using errcode='40001'; end if;
  end loop;
  delete from private.customer_empty_intake_bottle_context
    where tx=txid_current() and business_id=p_business_id and customer_id=p_customer_id;
  return jsonb_build_object('saved',true);
end;
$body$;

create function public.preview_linked_bottle_settlement(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.preview_linked_bottle_settlement(p_business_id,p_customer_id);
$$;
create function public.record_linked_bottle_settlement(p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_pickup_id uuid,p_bottles jsonb,p_reason text)
returns jsonb language sql security invoker set search_path='' as $$
 select private.record_linked_bottle_settlement(p_business_id,p_customer_id,p_sale_id,p_pickup_id,p_bottles,p_reason);
$$;
revoke all on function private.preview_linked_bottle_settlement(uuid,uuid),public.preview_linked_bottle_settlement(uuid,uuid),
 private.record_linked_bottle_settlement(uuid,uuid,uuid,uuid,jsonb,text),public.record_linked_bottle_settlement(uuid,uuid,uuid,uuid,jsonb,text)
 from public,anon,authenticated,service_role;
grant execute on function private.preview_linked_bottle_settlement(uuid,uuid),public.preview_linked_bottle_settlement(uuid,uuid),
 private.record_linked_bottle_settlement(uuid,uuid,uuid,uuid,jsonb,text),public.record_linked_bottle_settlement(uuid,uuid,uuid,uuid,jsonb,text)
 to authenticated;
commit;
