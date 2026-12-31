create function private.combined_owner_customer_deposit_returns(p_business_id uuid,p_customer_id uuid,p_offset integer default 0,p_open_only boolean default false)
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
           and i.kind=component->>'kind'
           and ((component->>'origin'='carry-crate' and i.product_id is null
                 and i.component_key=component->>'componentKey')
                or (coalesce(component->>'origin','drink')='drink'
                    and i.product_id=(component->>'productId')::uuid))
      ) intake
      where (case when component->>'kind' in ('complete-set','bare-crate') then (component->>'quantity')::bigint else 0 end)>intake.crates
         or (case component->>'kind' when 'complete-set' then (component->>'quantity')::bigint*(component->>'pockets')::integer
                when 'loose-bottle' then (component->>'quantity')::bigint else 0 end)>intake.bottles
    ))
   order by s.business_date desc,l.created_at desc,s.id desc limit page_size+1 offset p_offset
 ), visible as (
  select * from page order by business_date desc,created_at desc,sale_id desc limit page_size
 ), rows as (
  select v.sale_id,v.business_date,v.created_at,si.product_id,coalesce(si.product_name,
     'Carry crate · '||(selected.entry->>'family')||' · '||(selected.entry->>'pocketCount')||' pockets') product_name,
   line->>'kind' kind,
   case when bl.sale_id is not null then line->>'componentKey' end component_key,
   bl.crate_type_id carrier_id,
   (line->>'unitAmount')::integer unit_amount,(line->>'quantity')::integer original_units,(line->>'customAmount')::integer custom_amount,
   (line->>'pockets')::integer pockets,
   case when line->>'kind' in ('complete-set','bare-crate') then (line->>'quantity')::bigint else 0 end-returns.crates still_crates,
   case line->>'kind' when 'complete-set' then (line->>'quantity')::bigint*(line->>'pockets')::integer
     when 'loose-bottle' then (line->>'quantity')::bigint else 0 end-returns.bottles still_bottles,
   credits.earned,credits.paid
  from visible v cross join lateral jsonb_array_elements(v.components) line
  left join public.sale_items si on si.business_id=p_business_id and si.sale_id=v.sale_id
   and si.product_id=(line->>'productId')::uuid and coalesce(line->>'origin','drink')='drink'
  left join private.checkout_bare_crate_receipts br on br.business_id=p_business_id
   and br.sale_id=v.sale_id and line->>'origin'='carry-crate'
  left join private.checkout_bare_crate_lines bl on bl.sale_id=br.sale_id
   and bl.crate_type_id=(line->>'crateTypeId')::uuid
   and bl.quantity=(line->>'quantity')::integer
   and line->>'componentKey'='carry:'||bl.crate_type_id::text||':bare-crate'
  left join lateral (select x entry from jsonb_array_elements(br.selection) x
     where x->>'crateTypeId'=bl.crate_type_id::text and x->>'pocketCount'=line->>'pockets'
       and x->>'quantity'=line->>'quantity') selected on true
  cross join lateral (
   select coalesce(sum(i.crates),0)::bigint crates,coalesce(sum(i.bottles),0)::bigint bottles
    from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=v.sale_id
    and i.kind=line->>'kind' and (
       (si.product_id is not null and i.product_id=si.product_id)
       or (selected.entry is not null and i.product_id is null and i.component_key=line->>'componentKey'))
  ) returns
  cross join lateral (
   select coalesce(sum(c.amount),0)::bigint earned,coalesce(sum(p.amount),0)::bigint paid
   from private.deposit_return_credits c
   left join private.deposit_refund_payout_receipts p on (p.business_id,p.credit_request_id)=(c.business_id,c.request_id)
   where c.business_id=p_business_id and c.sale_id=v.sale_id and c.kind=line->>'kind' and (
       (si.product_id is not null and c.product_id=si.product_id)
       or (selected.entry is not null and c.product_id is null and c.component_key=line->>'componentKey'))
  ) credits
  where si.product_id is not null or selected.entry is not null
 )
 select jsonb_build_object('businessId',p_business_id,'customerId',p_customer_id,'customerName',customer_name,
  'hasMore',(select count(*)>page_size from page),
  'items',coalesce(jsonb_agg(jsonb_build_object('saleId',sale_id,'saleDate',business_date,'productId',product_id,
    'productName',product_name,'kind',kind,'unitAmount',unit_amount,'originalUnits',original_units,
    'pockets',pockets,'cratesStillOwed',still_crates,'bottlesStillOwed',still_bottles,
    'creditEarned',earned,'payoutRecorded',paid)||case when custom_amount is null then '{}'::jsonb else jsonb_build_object('customAmount',custom_amount) end
    ||case when carrier_id is null then '{}'::jsonb else jsonb_build_object(
      'origin','carry-crate','componentKey',component_key,'crateTypeId',carrier_id) end
    order by business_date desc,created_at desc,sale_id desc,product_name,product_id,kind,component_key),'[]'::jsonb)) into result from rows where not p_open_only or still_crates>0 or still_bottles>0;
 return result;
end $review$;

create function private.combined_owner_customer_refunds_due(p_business_id uuid,p_customer_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $due$
declare refunds jsonb;
begin
 if not public.can_view_customer_deposit_returns(p_business_id) or not exists (
   select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
 ) then raise exception 'Refunds unavailable' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('refundKey',r.request_id,'drink',r.product_name,
  'amount',r.amount,'returnedAt',r.created_at,'crates',r.crates,'bottles',r.bottles)
  order by r.created_at,r.request_id),'[]'::jsonb) into refunds from (
   select c.request_id,coalesce(i.product_name,
    'Carry crate · '||(selected.entry->>'family')||' · '||(selected.entry->>'pocketCount')||' pockets') product_name,
    c.amount,c.created_at,c.crates,c.bottles
   from private.deposit_return_credits c
   join public.sales s on (s.business_id,s.id)=(c.business_id,c.sale_id)
   left join public.sale_items i on (i.business_id,i.sale_id,i.product_id)=(c.business_id,c.sale_id,c.product_id)
   left join private.checkout_bare_crate_receipts br on br.business_id=c.business_id and br.sale_id=c.sale_id
    and c.product_id is null
   left join private.checkout_bare_crate_lines bl on bl.sale_id=br.sale_id
    and bl.crate_type_id=c.carrier_crate_id and c.component_key='carry:'||bl.crate_type_id::text||':bare-crate'
   left join lateral (select x entry from jsonb_array_elements(br.selection) x
    where x->>'crateTypeId'=bl.crate_type_id::text and x->>'quantity'=bl.quantity::text) selected on true
   where c.business_id=p_business_id and s.customer_id=p_customer_id
    and (i.product_id is not null or selected.entry is not null)
    and not exists(select from private.deposit_refund_payout_receipts p
     where p.business_id=c.business_id and p.credit_request_id=c.request_id)
   order by c.created_at,c.request_id limit 21
  ) r;
 return refunds;
end $due$;

revoke all on function private.combined_owner_customer_deposit_returns(uuid,uuid,integer,boolean),
 private.combined_owner_customer_refunds_due(uuid,uuid) from public,anon,authenticated,service_role;
