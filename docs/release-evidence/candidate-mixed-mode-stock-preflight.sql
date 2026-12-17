-- Disposable rehearsal only. Not an automatically applied migration.
-- Invoke only from an already authorized exact-price sale writer, before
-- posting a sale, retaining all its price, empties and idempotency checks.
-- Keep the existing per-line stock updates and stock trigger unchanged.
create function private.check_mixed_mode_sale_stock(p_depot uuid, p_lines jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  line jsonb;
  qty jsonb;
  ids uuid[];
  demand record;
begin
  if p_depot is null or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception using errcode='22023', message='Check the drinks in this sale.';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then
    raise exception using errcode='22023', message='Check the drinks in this sale.';
  end if;
  for line in select value from jsonb_array_elements(p_lines) loop
    qty:=line->'quantity';
    if jsonb_typeof(line) is distinct from 'object'
       or jsonb_typeof(qty) is distinct from 'object'
       or coalesce((line->>'productId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',true)
       or coalesce((line->>'mode') not in ('retail','wholesale'),true)
       or coalesce((qty->>'crates') !~ '^[0-9]{1,9}$',true)
       or coalesce((qty->>'fraction') !~ '^[0-3]$',true)
       or (qty ? 'eighths' and coalesce((qty->>'eighths') !~ '^[01357]$',true))
       or coalesce((qty->>'bottles') !~ '^[0-9]{1,9}$',true)
    then
      raise exception using errcode='22023', message='Check the sale quantities and prices.';
    end if;
    if line->>'mode'='retail' and ((qty->>'crates')::integer<>0
        or (qty->>'fraction')::integer<>0 or coalesce((qty->>'eighths')::integer,0)<>0)
    then
      raise exception using errcode='22023', message='Use bottles for a retail line.';
    end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(p_lines) as x(item)
    group by (item->>'productId')::uuid, item->>'mode' having count(*)>1
  ) then
    raise exception using errcode='22023', message='Review repeated drinks with the same price.';
  end if;
  select array_agg(distinct (item->>'productId')::uuid) into ids
  from jsonb_array_elements(p_lines) as x(item);

  -- Match the existing writer's order: product rows, then stock rows.
  perform 1 from public.products p where p.business_id=p_depot and p.id=any(ids)
    order by p.id for update;
  perform 1 from public.stock s where s.business_id=p_depot and s.product_id=any(ids)
    order by s.product_id for update;

  for demand in
    with parsed as (
      select (item->>'productId')::uuid as id, (item#>>'{quantity,crates}')::numeric as crates,
        (item#>>'{quantity,fraction}')::integer as fraction,
        coalesce((item#>>'{quantity,eighths}')::integer,0) as eighths,
        (item#>>'{quantity,bottles}')::numeric as bottles
      from jsonb_array_elements(p_lines) as x(item)
    )
    select x.id, s.total_bottles as available,
      sum(x.crates*p.bottles_per_crate+x.fraction*p.bottles_per_crate::numeric/4
        +x.eighths*p.bottles_per_crate::numeric/8+x.bottles) as needed,
      bool_or(p.id is null or p.bottles_per_crate is null or p.bottles_per_crate<=0
        or (x.fraction*p.bottles_per_crate::numeric)%4<>0
        or (x.eighths<>0 and (x.fraction<>0 or p.bottles_per_crate<>24))
        or (x.crates=0 and x.fraction=0 and x.eighths=0 and x.bottles=0)) as invalid
    from parsed x
    left join public.products p on p.id=x.id and p.business_id=p_depot
    left join public.stock s on s.product_id=x.id and s.business_id=p_depot
    group by x.id,s.total_bottles order by x.id
  loop
    if demand.invalid or demand.needed is null or demand.needed>2147483647 then
      raise exception using errcode='22023', message='Check the sale quantities.';
    end if;
    if demand.available is null or demand.available<demand.needed then
      raise exception using errcode='22023', message='Not enough stock for both lines. Review the sale.';
    end if;
  end loop;
end
$$;
revoke all on function private.check_mixed_mode_sale_stock(uuid,jsonb) from public, anon, authenticated;
