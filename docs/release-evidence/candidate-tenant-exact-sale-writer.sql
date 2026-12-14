-- Disposable candidate for the tenant writer. Requires the exact quote and
-- line precision and receipt candidates in the same sandbox. No production
-- rollout or grants. Tender, customer balances and the final charge use the
-- existing whole-naira contract; only the item display retains kobo.
create table private.exact_checkout_gate (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
insert into private.exact_checkout_gate(singleton) values(true);
alter table private.exact_checkout_gate enable row level security;
revoke all on private.exact_checkout_gate from public, anon, authenticated;

do $migration$
declare
  definition text := pg_get_functiondef(
    'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure
  );
  decl constant text := $a$  v_total integer := 0;
  v_line_total integer;$a$;
  payload constant text := $a$  v_payload:=jsonb_build_object($a$;
  pre_write constant text := $a$  if exists(select 1 from public.stock_movements where business_id=p_business_id and request_id=p_request_id)$a$;
  first_price constant text := $a$    if ((v_crates>0 or v_eighths>0) and v_product.full_crate_price is null)$a$;
  first_end constant text := $a$    v_total:=v_total+v_line_total;$a$;
  snapshot constant text := $a$ returning id into v_id;
  for v_line in select value from jsonb_array_elements(p_lines) loop$a$;
  paid_limit constant text := $a$  if p_paid>v_total then$a$;
  walk_in_guard constant text := $a$  if p_customer_id is null and (not private.matches_walk_in_sale(p_business_id,p_request_id)
      or p_paid<>v_total or v_total<=0 or v_has_shortage or v_deposit.transaction_id is not null
      or exists(select 1 from jsonb_array_elements(p_lines) x
        where coalesce(x->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb)) then
    raise exception using errcode='22023',message='Walk-in sales must be paid in full with no deposit or empties owed.';
  end if;$a$;
  charge_anchor text := paid_limit;
  write_loop constant text := $a$    v_line_total:=v_crates::numeric*coalesce(v_product.full_crate_price,0)+ceil(((v_fraction/2)*coalesce(v_half_price,0)
      +(v_fraction%2)*coalesce(v_quarter_price,0)+v_eighths*coalesce(v_product.full_crate_price::numeric,0)/8)/50)*50+v_loose::numeric*coalesce(v_product.bottle_price,0);
    insert into public.sale_items$a$;
  anchor text;
  affected integer;
begin
  -- Every hook must occur exactly once, otherwise don't change the writer.
  foreach anchor in array array[decl,payload,pre_write,first_price,first_end,snapshot,paid_limit,write_loop] loop
    affected := (length(definition)-length(replace(definition,anchor,'')))/length(anchor);
    if affected <> 1 then raise exception 'Tenant exact sale writer source changed. Review its SQL before rehearsing.'; end if;
  end loop;
  -- A prior walk-in layer puts its guard immediately before paid_limit.
  -- Finalize the authoritative quote before either layer compares payment.
  if strpos(definition,'private.matches_walk_in_sale(p_business_id,p_request_id)')>0 then
    charge_anchor := walk_in_guard||E'\n'||paid_limit;
    affected := (length(definition)-length(replace(definition,charge_anchor,'')))/length(charge_anchor);
    if affected <> 1 then raise exception 'Walk-in checkout guard source changed. Review before rehearsing exact pricing.'; end if;
  end if;
  definition := replace(definition,decl,$b$  v_total integer := 0;
  v_line_total numeric;
  v_exact boolean := false;
  v_exact_ratios jsonb := '[]'::jsonb;
  v_exact_charge jsonb;
  v_exact_index integer := 0;$b$);
  definition := replace(definition,payload,$b$  v_exact := exists (select from jsonb_array_elements(p_lines) x where x ? 'priceVersion' or x ? 'quotedTotalKobo');
  if v_exact then
    if jsonb_array_length(p_lines) > 100 or exists (
      select from jsonb_array_elements(p_lines) x
        where (x->>'priceVersion') is distinct from 'exact-naira10-up-v3'
        or coalesce((x->>'mode') not in ('retail','wholesale'), true)
        or jsonb_typeof(x->'quotedTotalKobo') is distinct from 'string'
        or coalesce((x->>'quotedTotalKobo') !~ '^(0|[1-9][0-9]{0,11})$',true)
    ) then raise exception using errcode='22023',message='Review the pricing for every drink.'; end if;
  end if;
  v_payload:=jsonb_build_object($b$);
  definition := replace(definition,pre_write,$b$  if v_exact then
    perform 1 from private.exact_checkout_gate where singleton and enabled for share;
    if not found then raise exception using errcode='42501',message='Exact checkout pricing is not available.'; end if;
  end if;
  if exists(select 1 from public.stock_movements where business_id=p_business_id and request_id=p_request_id)$b$);
  definition := replace(definition,first_price,$b$    if v_exact then
      v_exact_ratios := v_exact_ratios || jsonb_build_array(private.exact_checkout_line_ratio(
        v_product.bottles_per_crate,v_product.full_crate_price,v_product.half_crate_price,
        v_product.quarter_crate_price,v_product.bottle_price,
        v_crates,v_fraction,v_eighths,v_loose,v_line->>'mode'));
    else
    if ((v_crates>0 or v_eighths>0) and v_product.full_crate_price is null)$b$);
  definition := replace(definition,first_end,first_end||E'\n    end if;');
  definition := replace(definition,charge_anchor,$b$  if v_exact then
    v_exact_charge := private.exact_checkout_charge(v_exact_ratios);
    if exists (select from jsonb_array_elements(p_lines) x
      where (x->>'quotedTotalKobo') is distinct from (v_exact_charge->>'totalKobo')) then
      raise exception using errcode='22023',message='The sale total changed. Review the sale again.';
    end if;
    v_total := trim_scale((v_exact_charge->>'totalKobo')::numeric / 100);
  end if;
$b$||charge_anchor);
  definition := replace(definition,snapshot,$b$ returning id into v_id;
  if v_exact then
    insert into private.exact_receipt_rounding(sale_id,business_id,price_version,subtotal_kobo,rounding_kobo)
    values(v_id,p_business_id,'exact-naira10-up-v3',
      (v_exact_charge->>'subtotalKobo')::bigint,(v_exact_charge->>'roundingKobo')::integer);
  end if;
  for v_line in select value from jsonb_array_elements(p_lines) loop$b$);
  definition := replace(definition,write_loop,$b$    if v_exact then
      v_line_total := trim_scale((v_exact_charge->'lineKobo'->>v_exact_index)::numeric / 100);
      v_exact_index := v_exact_index + 1;
    else
      v_line_total:=v_crates::numeric*coalesce(v_product.full_crate_price,0)+ceil(((v_fraction/2)*coalesce(v_half_price,0)
        +(v_fraction%2)*coalesce(v_quarter_price,0)+v_eighths*coalesce(v_product.full_crate_price::numeric,0)/8)/50)*50+v_loose::numeric*coalesce(v_product.bottle_price,0);
    end if;
    insert into public.sale_items$b$);
  execute definition;
end;
$migration$;
