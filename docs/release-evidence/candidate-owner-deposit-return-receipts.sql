-- Read-only candidate, released only after the deposit ledger stack.
begin;
create function public.owner_customer_deposit_returns(p_business_id uuid,p_customer_id uuid,p_offset integer default 0,p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $review$
declare customer_name text; result jsonb; page_size constant integer:=30;
begin
 if p_open_only is null or p_offset is null or p_offset<0 or p_offset>100000 then
  raise exception 'Invalid receipt page' using errcode='22023';
 end if;
 select c.name into customer_name from public.customers c
  join private.businesses b on b.id=c.business_id
  join private.business_memberships m on m.business_id=b.id
  where b.id=p_business_id and c.id=p_customer_id and b.legacy_singleton is null
   and b.status='active' and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active';
 if not found then raise exception 'Customer deposits unavailable' using errcode='42501'; end if;
 with page as materialized (
  select s.id sale_id,s.business_date,l.created_at,l.components
   from private.sale_deposit_liabilities l join public.sales s on (s.business_id,s.id)=(l.business_id,l.sale_id)
   where l.business_id=p_business_id and s.customer_id=p_customer_id
    and (not p_open_only or exists(
      select 1 from jsonb_array_elements(l.components) component
      cross join lateral (
        select coalesce(sum(i.crates),0) crates,coalesce(sum(i.bottles),0) bottles
         from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=s.id
           and i.product_id=(component->>'productId')::uuid and i.kind=component->>'kind'
      ) intake
      where (case when component->>'kind' in ('complete-set','bare-crate') then (component->>'quantity')::bigint else 0 end)>intake.crates
         or (case component->>'kind' when 'complete-set' then (component->>'quantity')::bigint*(component->>'pockets')::integer
                when 'loose-bottle' then (component->>'quantity')::bigint else 0 end)>intake.bottles
    ))
   order by s.business_date desc,l.created_at desc,s.id desc limit page_size+1 offset p_offset
 ), visible as (
  select * from page order by business_date desc,created_at desc,sale_id desc limit page_size
 ), rows as (
  select v.sale_id,v.business_date,v.created_at,si.product_id,si.product_name,line->>'kind' kind,
   (line->>'unitAmount')::integer unit_amount,(line->>'quantity')::integer original_units,
   (line->>'pockets')::integer pockets,
   case when line->>'kind' in ('complete-set','bare-crate') then (line->>'quantity')::bigint else 0 end-returns.crates still_crates,
   case line->>'kind' when 'complete-set' then (line->>'quantity')::bigint*(line->>'pockets')::integer
     when 'loose-bottle' then (line->>'quantity')::bigint else 0 end-returns.bottles still_bottles,
   credits.earned,credits.paid
  from visible v cross join lateral jsonb_array_elements(v.components) line
  join public.sale_items si on si.business_id=p_business_id and si.sale_id=v.sale_id and si.product_id=(line->>'productId')::uuid
  cross join lateral (
   select coalesce(sum(i.crates),0)::bigint crates,coalesce(sum(i.bottles),0)::bigint bottles
    from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=v.sale_id
    and i.product_id=si.product_id and i.kind=line->>'kind'
  ) returns
  cross join lateral (
   select coalesce(sum(c.amount),0)::bigint earned,coalesce(sum(p.amount),0)::bigint paid
   from private.deposit_return_credits c
   left join private.deposit_refund_payout_receipts p on (p.business_id,p.credit_request_id)=(c.business_id,c.request_id)
   where c.business_id=p_business_id and c.sale_id=v.sale_id and c.product_id=si.product_id and c.kind=line->>'kind'
  ) credits
 )
 select jsonb_build_object('businessId',p_business_id,'customerId',p_customer_id,'customerName',customer_name,
  'hasMore',(select count(*)>page_size from page),
  'items',coalesce(jsonb_agg(jsonb_build_object('saleId',sale_id,'saleDate',business_date,'productId',product_id,
    'productName',product_name,'kind',kind,'unitAmount',unit_amount,'originalUnits',original_units,
    'pockets',pockets,'cratesStillOwed',still_crates,'bottlesStillOwed',still_bottles,
    'creditEarned',earned,'payoutRecorded',paid)
    order by business_date desc,created_at desc,sale_id desc,product_name,product_id,kind),'[]'::jsonb)) into result from rows where not p_open_only or still_crates>0 or still_bottles>0;
 return result;
end $review$;
revoke all on function public.owner_customer_deposit_returns(uuid,uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.owner_customer_deposit_returns(uuid,uuid,integer,boolean) to authenticated;
create function public.can_view_customer_deposit_returns(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $available$
 select exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
   and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active');
$available$;
revoke all on function public.can_view_customer_deposit_returns(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_view_customer_deposit_returns(uuid) to authenticated;
commit;
