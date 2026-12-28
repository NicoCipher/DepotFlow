-- Release candidate only: verify the amount and method of the original
-- refundable deposit using the existing receipt token. No customer ledger.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
-- Project only sale-time display facts, never the component record or identifiers.
create function private.original_deposit_empties(p_business uuid,p_sale uuid,p_components jsonb)
returns jsonb language sql stable security definer set search_path='' as $empties$
 with entries as (
   select line->>'productId' as product, line->>'kind' as kind,
     case when line->>'quantity' ~ '^[1-9][0-9]{0,9}$' then (line->>'quantity')::bigint end as units,
     case when line->>'pockets' ~ '^[1-9][0-9]{0,2}$' then (line->>'pockets')::integer end as pockets
   from jsonb_array_elements(p_components) line
 ), resolved as (
   select e.*,i.product_name from entries e
   left join public.sale_items i on i.business_id=p_business and i.sale_id=p_sale and i.product_id::text=e.product
 ), item_totals as (
   select product, product_name,
    sum(case when kind in ('complete-set','bare-crate') then units else 0 end) crates,
    sum(case when kind='complete-set' then units*pockets when kind='loose-bottle' then units else 0 end) bottles
   from resolved group by product,product_name
 )
 select case when (select count(*) from resolved) between 1 and 300
  and not exists(select from resolved where units is null or units>2147483647 or kind is null
   or kind not in ('complete-set','bare-crate','loose-bottle') or nullif(btrim(product_name),'') is null
   or (kind='complete-set' and (pockets is null or pockets not between 1 and 120)))
  and not exists(select from resolved group by product,kind having count(*)<>1)
 then (select jsonb_agg(jsonb_build_object('drink',product_name,'crates',crates,'bottles',bottles)
       order by product_name,product) from item_totals)
 end;
$empties$;
revoke all on function private.original_deposit_empties(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
do $install$
declare
 definition text:=pg_get_functiondef('public.verify_receipt(uuid)'::regprocedure);
 anchor text:=$anchor$    'account', s.account_receipt,$anchor$;
begin
 if md5(definition)<>'53f2f7d10b24528cc9ea011ffed952df'
   or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
  raise exception 'Receipt verifier changed; review the deposit disclosure before installing';
 end if;
 execute replace(definition,anchor,anchor||$addition$
    'refundable_deposit', (select jsonb_strip_nulls(jsonb_build_object('amount',l.amount,'method',l.payment_method,
      'original_empties',private.original_deposit_empties(l.business_id,l.sale_id,l.components)))
      from private.sale_deposit_liabilities l where l.business_id=s.business_id and l.sale_id=s.id),$addition$);
end $install$;
commit;
