-- Apply only after review against this exact hosted writer.
-- No gate, table, grant, sale, payment or inventory data changes.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';
do $fix$
declare
 writer constant regprocedure := 'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure;
 definition text := pg_get_functiondef(writer);
 prior constant text := $prior$  if p_customer_id is null and (not private.matches_walk_in_sale(p_business_id,p_request_id)
      or p_paid<>v_total or v_total<=0 or v_has_shortage or v_deposit.transaction_id is not null
      or exists(select 1 from jsonb_array_elements(p_lines) x
        where coalesce(x->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb)) then
    raise exception using errcode='22023',message='Walk-in sales must be paid in full with no deposit or empties owed.';
  end if;
  if v_exact then
    v_exact_charge := case when v_price_version='exact-naira10-per-line-v4'
      then private.exact_checkout_per_line_charge(v_exact_ratios)
      else private.exact_checkout_charge(v_exact_ratios) end;
    if exists (select from jsonb_array_elements(p_lines) x
      where (x->>'quotedTotalKobo') is distinct from (v_exact_charge->>'totalKobo')) then
      raise exception using errcode='22023',message='The sale total changed. Review the sale again.';
    end if;
    v_total := trim_scale((v_exact_charge->>'totalKobo')::numeric / 100);
  end if;$prior$;
 corrected constant text := $corrected$  if v_exact then
    v_exact_charge := case when v_price_version='exact-naira10-per-line-v4'
      then private.exact_checkout_per_line_charge(v_exact_ratios)
      else private.exact_checkout_charge(v_exact_ratios) end;
    if exists (select from jsonb_array_elements(p_lines) x
      where (x->>'quotedTotalKobo') is distinct from (v_exact_charge->>'totalKobo')) then
      raise exception using errcode='22023',message='The sale total changed. Review the sale again.';
    end if;
    v_total := trim_scale((v_exact_charge->>'totalKobo')::numeric / 100);
  end if;
  if p_customer_id is null and (not private.matches_walk_in_sale(p_business_id,p_request_id)
      or p_paid<>v_total or v_total<=0 or v_has_shortage or v_deposit.transaction_id is not null
      or exists(select 1 from jsonb_array_elements(p_lines) x
        where coalesce(x->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb)) then
    raise exception using errcode='22023',message='Walk-in sales must be paid in full with no deposit or empties owed.';
  end if;$corrected$;
begin
 if md5(definition) <> '7eeb668215654efe39ce1d8e012c49a6' or
    (length(definition)-length(replace(definition,prior,'')))/length(prior) <> 1 then
  raise exception 'Checkout writer differs from reviewed baseline. No change applied.';
 end if;
 execute replace(definition,prior,corrected);
end;
$fix$;
commit;
