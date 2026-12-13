-- Candidate only: exact account total and a small reviewable page.
-- Does not issue, return, forgive or refund a crate or activate checkout.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_packing_account_summary(
 p_business uuid,p_customer uuid,p_after_at timestamptz default null,
 p_after_sale uuid default null,p_after_type uuid default null
) returns jsonb language plpgsql stable security definer set search_path='' as $summary$
begin
 if not exists (
   select 1 from private.business_memberships m join private.businesses d on d.id=m.business_id
   join public.customers c on c.business_id=d.id and c.id=p_customer
   where d.id=p_business and d.status='active' and d.legacy_singleton is null
     and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
 ) then raise exception 'Packing account unavailable' using errcode='42501'; end if;
 if num_nonnulls(p_after_at,p_after_sale,p_after_type) not in (0,3)
    or (p_after_at is not null and not isfinite(p_after_at))
 then raise exception 'Invalid packing account page' using errcode='22023'; end if;
 return (
  with totals as (
   select coalesce(sum(issued-returned),0) outstanding, count(*) loans
   from private.packing_crate_loans
   where business_id=p_business and customer_id=p_customer and returned<issued
  ), bounded as materialized (
   select created_at,sale_id,crate_type_id,crate_label,issued-returned quantity
   from private.packing_crate_loans
   where business_id=p_business and customer_id=p_customer and returned<issued
     and (p_after_at is null or (created_at,sale_id,crate_type_id)>(p_after_at,p_after_sale,p_after_type))
   order by created_at,sale_id,crate_type_id limit 13
  ), page as materialized (
   select * from bounded order by created_at,sale_id,crate_type_id limit 12
  )
  select jsonb_build_object(
    'outstandingCrates',totals.outstanding,'outstandingLoans',totals.loans,
    'loans',coalesce((select jsonb_agg(jsonb_build_object(
     'saleId',sale_id,'crateTypeId',crate_type_id,'name',crate_label,'quantityOwed',quantity
    ) order by created_at,sale_id,crate_type_id) from page),'[]'::jsonb),
    'next',case when (select count(*) from bounded)>12 then (
      select jsonb_build_object('at',created_at,'saleId',sale_id,'crateTypeId',crate_type_id)
      from page order by created_at desc,sale_id desc,crate_type_id desc limit 1
    ) else null end
  ) from totals
 );
end
$summary$;
revoke all on function public.owner_packing_account_summary(uuid,uuid,timestamptz,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_packing_account_summary(uuid,uuid,timestamptz,uuid,uuid)
 to authenticated;
commit;
