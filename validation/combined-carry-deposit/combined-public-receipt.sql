-- Local candidate: original verified receipt token discloses display facts
-- only, never internal product, crate or component identifiers.
create or replace function private.original_deposit_empties(p_business uuid,p_sale uuid,p_components jsonb)
returns jsonb language sql stable security definer set search_path='' as $empties$
 with entries as (
  select line->>'productId' product,line->>'kind' kind,line->>'origin' origin,
   line->>'componentKey' component_key,line->>'crateTypeId' crate,
   case when line->>'quantity' ~ '^[1-9][0-9]{0,9}$' then (line->>'quantity')::bigint end units,
   case when line->>'pockets' ~ '^[1-9][0-9]{0,2}$' then (line->>'pockets')::integer end pockets
  from jsonb_array_elements(p_components) line
 ), resolved as (
  select e.*,
   coalesce(i.product_name,'Carry crate · '||(selected.entry->>'family')||' · '||(selected.entry->>'pocketCount')||' pockets') product_name,
   case when e.origin='carry-crate' then e.component_key else e.product end display_key
  from entries e
  left join public.sale_items i on i.business_id=p_business and i.sale_id=p_sale
   and i.product_id::text=e.product and coalesce(e.origin,'drink')='drink'
  left join private.checkout_bare_crate_receipts br on br.business_id=p_business and br.sale_id=p_sale
   and e.origin='carry-crate' and e.product is null and e.kind='bare-crate'
  left join private.checkout_bare_crate_lines bl on bl.sale_id=br.sale_id
   and bl.crate_type_id::text=e.crate and e.component_key='carry:'||bl.crate_type_id::text||':bare-crate'
   and bl.quantity=e.units
  left join lateral (select x entry from jsonb_array_elements(br.selection) x
    where x->>'crateTypeId'=bl.crate_type_id::text and x->>'quantity'=e.units::text
      and x->>'pocketCount'=e.pockets::text) selected on true
 ), item_totals as (
  select display_key,product_name,
   sum(case when kind in ('complete-set','bare-crate') then units else 0 end) crates,
   sum(case when kind='complete-set' then units*pockets when kind='loose-bottle' then units else 0 end) bottles
  from resolved group by display_key,product_name
 )
 select case when (select count(*) from resolved) between 1 and 300
  and not exists(select from resolved where display_key is null or units is null or units>2147483647 or kind is null
   or kind not in ('complete-set','bare-crate','loose-bottle') or nullif(btrim(product_name),'') is null
   or (kind='complete-set' and (pockets is null or pockets not between 1 and 120))
   or (origin='carry-crate' and (kind<>'bare-crate' or product is not null)))
  and not exists(select from resolved group by display_key,kind having count(*)<>1)
 then (select jsonb_agg(jsonb_build_object('drink',product_name,'crates',crates,'bottles',bottles)
       order by product_name,display_key) from item_totals)
 end;
$empties$;
revoke all on function private.original_deposit_empties(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
