-- #130 candidate only. This is a pre-sale quote, never a write token.
begin;
create function public.preview_checkout_older_empty_balances(
  p_business_id uuid, p_customer_id uuid, p_crate_ids uuid[], p_bottle_types text[]
) returns jsonb
language plpgsql stable security definer set search_path=''
as $read$
declare
  v_actor uuid := auth.uid();
  v_balances jsonb;
begin
  if v_actor is null or not exists (
    select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join public.customers c on c.business_id=b.id and c.id=p_customer_id and c.archived_at is null
    where m.business_id=p_business_id and m.user_id=v_actor
      and m.member_kind='owner' and m.status='active'
      and b.status='active' and b.legacy_singleton is null
  ) then
    raise exception 'Checkout empty balances are unavailable' using errcode='42501';
  end if;
  if p_crate_ids is null or p_bottle_types is null
    or cardinality(p_crate_ids)+cardinality(p_bottle_types)>100
    or exists(select 1 from unnest(p_crate_ids) x where x is null)
    or exists(select 1 from unnest(p_bottle_types) x
      where x is null or x='' or pg_catalog.length(x)>128 or x<>btrim(x) or x ~ '[[:cntrl:]]')
  then raise exception 'Check the returned empty types' using errcode='22023'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'depotId',p_business_id,'customerId',p_customer_id,
      'kind',balance.kind,'type',balance.type,'outstanding',balance.quantity,
      'reserved',private.deposit_reserved_empty_units(p_business_id,p_customer_id,balance.kind,balance.type))
      order by balance.kind,balance.type),'[]'::jsonb)
    into v_balances
  from (
    select 'crate'::text kind,o.crate_type_id::text type,o.quantity
    from public.crate_obligations o
    join public.crate_types t on t.id=o.crate_type_id and t.business_id=o.business_id and not t.is_legacy
    where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0
      and o.crate_type_id=any(p_crate_ids)
    union all
    select 'bottle'::text kind,o.bottle_type type,o.quantity
    from public.bottle_obligations o
    where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0
      and o.bottle_type=any(p_bottle_types)
      and exists(select 1 from public.products p where p.business_id=o.business_id
        and p.bottles_returnable and p.bottle_type=o.bottle_type)
  ) balance;
  return jsonb_build_object('depotId',p_business_id,'customerId',p_customer_id,'balances',v_balances);
end;
$read$;
revoke all on function public.preview_checkout_older_empty_balances(uuid,uuid,uuid[],text[])
from public,anon,authenticated,service_role;
grant execute on function public.preview_checkout_older_empty_balances(uuid,uuid,uuid[],text[]) to authenticated;
commit;
