-- Read-only, scoped history index for the depot Records page.
-- Deploy after the return and opening balance tables. This does not backfill records.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
create function private.owner_depot_records_index(p_business_id uuid,p_from date,p_to date,p_kind text,p_search text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $body$
declare query text:=lower(btrim(coalesce(p_search,'')));
begin
  if not public.can_record_customer_empty_intake(p_business_id) then
    raise exception 'Depot records unavailable' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_offset is null or p_offset not between 0 and 299940
    or p_kind is null or p_kind not in ('all','sale','empties','opening') or length(query)>120 then
    raise exception 'Invalid records filters' using errcode='22023';
  end if;
  return (
    with source_rows as (
      (select s.id,'sale'::text kind,'sale'::text source,s.business_date as "day",s.created_at,
        null::uuid customer_id,null::text customer_name,null::text reference,0 amount,0 sets,0 crates,0 bottles,false archived
      from public.sales s where p_kind in ('all','sale') and s.business_id=p_business_id and s.business_date between p_from and p_to
        and (query='' or strpos(lower(coalesce(s.receipt_customer_name,'')),query)>0 or strpos(lower(coalesce(s.receipt_number,'')),query)>0
          or (s.customer_id is null and s.receipt_customer_name='Walk-in customer' and exists(
            select from public.walk_in_sale_customers l join public.customers c on c.business_id=l.business_id and c.id=l.customer_id
            where l.business_id=s.business_id and l.sale_id=s.id and strpos(lower(c.name),query)>0)))
      order by s.business_date desc,s.created_at desc,s.id desc limit p_offset+31)
      union all
      (select p.id,'payment','payment',p.business_date,p.created_at,null,null,null,0,0,0,0,false
      from public.customer_payments p where p_kind='all' and p.business_id=p_business_id and p.business_date between p_from and p_to
        and (query='' or strpos(lower(coalesce(p.receipt_customer_name,'')),query)>0 or strpos(lower(coalesce(p.receipt_number,'')),query)>0)
      order by p.business_date desc,p.created_at desc,p.id desc limit p_offset+31)
      union all
      (select i.request_id,'empties','pickup',i.business_date,i.recorded_at,c.id,c.name,null,0,
        coalesce((select sum((e->>'quantity')::integer) from jsonb_array_elements(i.receipt->'complete') e),0),
        coalesce((select sum((e->>'quantity')::integer) from jsonb_array_elements(i.receipt->'bare') e),0),
        coalesce((select sum((e->>'quantity')::integer) from jsonb_array_elements(i.receipt->'loose') e),0),c.archived_at is not null
      from private.customer_empty_intake_receipts i join public.customers c on c.business_id=i.business_id and c.id=i.customer_id
      where p_kind in ('all','empties') and i.business_id=p_business_id and i.business_date between p_from and p_to
        and (query='' or strpos(lower(c.name),query)>0)
      order by i.business_date desc,i.recorded_at desc,i.request_id desc limit p_offset+31)
      union all
      (select v.request_id,'empties','deposit',(v.recorded_at at time zone 'Africa/Lagos')::date,v.recorded_at,c.id,c.name,s.receipt_number,0,0,0,0,c.archived_at is not null
      from private.customer_deposit_return_visits v join public.customers c on c.business_id=v.business_id and c.id=v.customer_id
      join public.sales s on s.business_id=v.business_id and s.id=v.sale_id
      where p_kind in ('all','empties') and v.business_id=p_business_id
        and v.recorded_at>=(p_from::timestamp at time zone 'Africa/Lagos')
        and v.recorded_at<((p_to+1)::timestamp at time zone 'Africa/Lagos')
        and (query='' or strpos(lower(c.name),query)>0 or strpos(lower(coalesce(s.receipt_number,'')),query)>0)
      order by v.recorded_at desc,v.request_id desc limit p_offset+31)
      union all
      (select o.id,'opening','opening',o.business_date,o.created_at,c.id,c.name,null,o.amount,0,
        coalesce((select sum((e->>'quantity')::bigint) from jsonb_array_elements(o.crates) e),0),
        coalesce((select sum((e->>'quantity')::bigint) from jsonb_array_elements(o.bottles) e),0),c.archived_at is not null
      from public.customer_opening_balances o join public.customers c on c.business_id=o.business_id and c.id=o.customer_id
      where p_kind in ('all','opening') and o.business_id=p_business_id and o.business_date between p_from and p_to
        and (query='' or strpos(lower(c.name),query)>0)
      order by o.business_date desc,o.created_at desc,o.id desc limit p_offset+31)
    ), page as (
      select * from source_rows order by "day" desc,created_at desc,source,id desc limit 31 offset p_offset
    )
    select coalesce(jsonb_agg(to_jsonb(page) order by "day" desc,created_at desc,source,id desc),'[]'::jsonb) from page
  );
end;
$body$;
create function public.owner_depot_records_index(p_business_id uuid,p_from date,p_to date,p_kind text,p_search text,p_offset integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.owner_depot_records_index(p_business_id,p_from,p_to,p_kind,p_search,p_offset);
$$;
revoke all on function private.owner_depot_records_index(uuid,date,date,text,text,integer),
 public.owner_depot_records_index(uuid,date,date,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.owner_depot_records_index(uuid,date,date,text,text,integer),
 public.owner_depot_records_index(uuid,date,date,text,text,integer) to authenticated;
commit;
