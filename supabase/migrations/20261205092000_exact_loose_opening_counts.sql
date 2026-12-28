-- Preserve the physical split in opening counts only. No new operational
-- permission, stock updates, gate changes or migration replay in this file.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $rewrite$
declare
 count_src text:=pg_get_functiondef(
  'public.count_business_product_stock(uuid,uuid,uuid,numeric,numeric,integer,integer,date)'::regprocedure);
 opening_src text:=pg_get_functiondef(
  'public.record_business_physical_opening(uuid,uuid,text,text,integer,integer,integer,date)'::regprocedure);
 count_name constant text:='CREATE OR REPLACE FUNCTION public.count_business_product_stock(';
 count_sig constant text:='p_business_date date)';
 count_check constant text:='or p_loose_bottles>=v_product.bottles_per_crate';
 opening_check constant text:='if p_pack<=0 or p_loose>=p_pack';
 opening_call constant text:=$old_call$public.count_business_product_stock(
   p_business_id,p_request_id,v_id,p_quantity,p_loose,0,
   p_pack,p_business_date
  )$old_call$;
 anchor text;
begin
 foreach anchor in array array[count_name,count_sig,count_check] loop
  if (length(count_src)-length(replace(count_src,anchor,'')))/length(anchor)<>1 then
   raise exception 'Count writer prerequisite drift: %',anchor;
  end if;
 end loop;
 foreach anchor in array array[opening_check,opening_call] loop
  if (length(opening_src)-length(replace(opening_src,anchor,'')))/length(anchor)<>1 then
   raise exception 'Opening writer prerequisite drift: %',anchor;
  end if;
 end loop;
 if strpos(count_src,'NEVER-COUNTED check')=0
    or strpos(count_src,'private.business_receiving_requests')=0
    or strpos(opening_src,'private.business_physical_opening_lines')=0 then
  raise exception 'Existing stock lock or request fence missing';
 end if;
 execute replace(replace(replace(count_src,count_name,
    'CREATE FUNCTION private.count_business_product_stock_impl('),
    count_sig,'p_business_date date, p_exact_opening boolean)'),
    count_check,'or (p_exact_opening is not true and p_loose_bottles>=v_product.bottles_per_crate)');
 execute replace(replace(opening_src,opening_check,'if p_pack<=0'),
    opening_call,$new_call$private.count_business_product_stock_impl(
   p_business_id,p_request_id,v_id,p_quantity,p_loose,0,
   p_pack,p_business_date,true
  )$new_call$);
end;
$rewrite$;

revoke all on function private.count_business_product_stock_impl(
 uuid,uuid,uuid,numeric,numeric,integer,integer,date,boolean
) from public,anon,authenticated,service_role;

-- Same public signature and ACL. A normal count retains its old rule.
create or replace function public.count_business_product_stock(
 p_business_id uuid,p_request_id uuid,p_product_id uuid,
 p_crates numeric,p_loose_bottles numeric,p_expected_total integer,
 p_expected_bottles_per_crate integer,p_business_date date
) returns jsonb language sql volatile security definer set search_path=''
as $ordinary$
 select private.count_business_product_stock_impl(
  p_business_id,p_request_id,p_product_id,p_crates,p_loose_bottles,
  p_expected_total,p_expected_bottles_per_crate,p_business_date,false
 );
$ordinary$;

-- App-first deploy on an older database keeps the old input validation.
create function public.supports_exact_opening_drink_count(p_business_id uuid)
returns boolean language sql stable security definer set search_path=''
as $supported$
 select private.owns_new_business(p_business_id) and exists(
   select 1 from private.businesses where id=p_business_id and status='setup'
 );
$supported$;
revoke all on function public.supports_exact_opening_drink_count(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.supports_exact_opening_drink_count(uuid) to authenticated;
commit;
