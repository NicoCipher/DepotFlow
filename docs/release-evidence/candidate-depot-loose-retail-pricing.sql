-- Disposable-only pricing candidate. Not a live migration or permission change.
-- Reuses one physical product line, exact v5 pricing, and existing writer.
do $preflight$
begin
 if md5(pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure)) <> '90e54cc4f49f07b78d321d451b2df7c8'
 or md5(pg_get_functiondef('private.exact_checkout_line_ratio(integer,integer,integer,integer,integer,integer,integer,integer,integer,text)'::regprocedure)) <> '672e0868dca0548060f4d06ad686625c'
 or md5(pg_get_functiondef('private.exact_checkout_five_naira_charge(jsonb)'::regprocedure)) <> '1917447527c96f67837122ff48b47f8b'
 or md5(pg_get_functiondef('public.depot_exact_checkout_price_version(uuid)'::regprocedure)) <> '82fa04ddb85a7a9ef35f6f513309c8ae'
 then raise exception 'Review current exact checkout definitions'; end if;
end $preflight$;

create function private.exact_checkout_wholesale_with_retail_loose_ratio(
 p_pack integer,p_full integer,p_half integer,p_quarter integer,p_retail integer,
 p_crates integer,p_fraction integer,p_eighths integer,p_bottles integer,p_mode text
) returns numeric[] language plpgsql immutable set search_path='' as $ratio$
declare crate_ratio numeric[];
begin
 if p_mode is distinct from 'wholesale' or p_crates is null or p_crates<1
 or p_fraction is distinct from 0 or p_eighths is distinct from 0
 or p_bottles is null or p_bottles<1 or p_retail is null or p_retail<0
 then raise exception using errcode='22023',message='Choose whole crates and loose retail bottles.'; end if;
 crate_ratio:=private.exact_checkout_line_ratio(p_pack,p_full,p_half,p_quarter,p_retail,
   p_crates,p_fraction,p_eighths,0,p_mode);
 return array[crate_ratio[1]+p_bottles::numeric*p_retail::numeric*100*crate_ratio[2],crate_ratio[2]];
end $ratio$;
revoke all on function private.exact_checkout_wholesale_with_retail_loose_ratio(integer,integer,integer,integer,integer,integer,integer,integer,integer,text)
 from public,anon,authenticated,service_role;

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 payload_anchor text:=$a$  v_payload:=jsonb_build_object(
    'business',p_business_id,'customer',p_customer_id,'date',p_business_date,$a$;
 price_anchor text:=$a$      v_exact_ratios := v_exact_ratios || jsonb_build_array(private.exact_checkout_line_ratio(
        v_product.bottles_per_crate,v_product.full_crate_price,v_product.half_crate_price,
        v_product.quarter_crate_price,v_product.bottle_price,
        v_crates,v_fraction,v_eighths,v_loose,v_line->>'mode'));$a$;
begin
 if (length(w)-length(replace(w,payload_anchor,'')))/length(payload_anchor)<>1
 or (length(w)-length(replace(w,price_anchor,'')))/length(price_anchor)<>1
 then raise exception 'Unexpected checkout price anchors'; end if;
 w:=replace(w,payload_anchor,$b$  if exists(select from jsonb_array_elements(p_lines) x where x ? 'loosePriceMode'
   and (not v_exact or v_price_version is distinct from 'exact-naira5-per-line-v5'
     or jsonb_typeof(x->'loosePriceMode') is distinct from 'string'
     or x->>'loosePriceMode' is distinct from 'retail'
     or x->>'mode' is distinct from 'wholesale'))
  then raise exception using errcode='22023',message='Review the loose bottle prices.'; end if;
$b$||payload_anchor);
 w:=replace(w,price_anchor,$b$      if v_line ? 'loosePriceMode' then
        v_exact_ratios := v_exact_ratios || jsonb_build_array(private.exact_checkout_wholesale_with_retail_loose_ratio(
          v_product.bottles_per_crate,v_product.full_crate_price,v_product.half_crate_price,
          v_product.quarter_crate_price,v_product.bottle_price,
          v_crates,v_fraction,v_eighths,v_loose,v_line->>'mode'));
      else
$b$||price_anchor||$b$
      end if;$b$);
 execute w;
end $install$;
-- Existing exact-price version gate is the only scope; no new setting.
create function public.depot_loose_retail_price_available(p_business_id uuid) returns boolean
 language sql stable security definer set search_path='' as $available$
 select coalesce(public.depot_exact_checkout_price_version(p_business_id)='exact-naira5-per-line-v5',false)
$available$;
revoke all on function public.depot_loose_retail_price_available(uuid) from public,anon,authenticated,service_role;
grant execute on function public.depot_loose_retail_price_available(uuid) to authenticated;

-- Saved quantities and locked rates only; never expose the private request.
create function private.loose_retail_receipt_detail(p_payload jsonb,p_product uuid,
 p_bottles integer,p_pack integer,p_crates integer,p_amount numeric)
 returns jsonb language plpgsql stable set search_path='' as $detail$
declare x jsonb; n integer; loose integer; whole_rate numeric; loose_rate numeric; exact_amount numeric;
begin
 select count(*),max(e::text)::jsonb into n,x from jsonb_array_elements(
   case when jsonb_typeof(p_payload->'lines')='array' then p_payload->'lines' else '[]'::jsonb end) e
 where e->>'productId'=p_product::text and e ? 'loosePriceMode';
 if n=0 then return '{}'::jsonb; end if;
 if n<>1 or x->>'loosePriceMode' is distinct from 'retail'
 or x->>'mode' is distinct from 'wholesale'
 or x->>'priceVersion' is distinct from 'exact-naira5-per-line-v5'
 or (x->'quantity'->>'crates')::integer is distinct from p_crates
 or (x->'quantity'->>'fraction')::integer is distinct from 0
 or coalesce((x->'quantity'->>'eighths')::integer,0)<>0
 or (x->'expected'->>'size')::integer is distinct from p_pack
 then raise exception 'Saved loose-bottle pricing is inconsistent'; end if;
 loose:=(x->'quantity'->>'bottles')::integer;
 whole_rate:=(x->'expected'->>'full')::numeric;
 loose_rate:=(x->'expected'->>'bottle')::numeric;
 exact_amount:=p_crates*whole_rate+loose*loose_rate;
 if p_crates<1 or loose is null or loose<1 or whole_rate is null or whole_rate<0
 or loose_rate is null or loose_rate<0
 or p_crates::numeric*p_pack+loose<>p_bottles
 or ceil(exact_amount/5)*5 is distinct from p_amount
 then raise exception 'Saved loose-bottle amounts are inconsistent'; end if;
 return jsonb_build_object('looseRetailPricing',jsonb_build_object('crates',p_crates,'crateRate',whole_rate,
  'bottles',loose,'bottleRate',loose_rate,'rounding',p_amount-exact_amount));
end $detail$;
revoke all on function private.loose_retail_receipt_detail(jsonb,uuid,integer,integer,integer,numeric)
 from public,anon,authenticated,service_role;

do $receipt$
declare v text:=pg_get_functiondef('public.verify_receipt(uuid)'::regprocedure);
 anchor text:=$a$            'amount', i.line_total
          )
          order by i.id$a$;
begin
 if md5(v)<>'6fa7325d9b174195bcd695e0441c651f'
 or (length(v)-length(replace(v,anchor,'')))/length(anchor)<>1
 then raise exception 'Review current public receipt definition'; end if;
 v:=replace(v,anchor,$a$            'amount', i.line_total
          ) || private.loose_retail_receipt_detail(s.request_payload,i.product_id,
             i.total_bottles,i.bottles_per_crate,i.whole_crates,i.line_total)
          order by i.id$a$);
 execute v;
end $receipt$;

-- Reuse the already authenticated request-status snapshot; no new endpoint.
do $owner_snapshot$
declare v text:=pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure);
 anchor text:=$a$  'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt);$a$;
begin
 if md5(v)<>'8f3b926a435d01302c5d7f69e0dd5cad'
 or (length(v)-length(replace(v,anchor,'')))/length(anchor)<>1
 then raise exception 'Review current owner receipt recovery definition'; end if;
 v:=replace(v,anchor,$a$  'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt)
 || coalesce((select jsonb_build_object('looseRetailItems',jsonb_agg(
   jsonb_build_object('itemId',i.id,'productId',i.product_id)||r.detail order by i.id))
   from public.sale_items i cross join lateral (
    select private.loose_retail_receipt_detail(sale.request_payload,i.product_id,i.total_bottles,
      i.bottles_per_crate,i.whole_crates,i.line_total) as detail
   ) r
   where i.business_id=p_business_id and i.sale_id=sale.id and r.detail ? 'looseRetailPricing'
   having count(*)>0),'{}'::jsonb);$a$);
 execute v;
end $owner_snapshot$;
