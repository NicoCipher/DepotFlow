-- Reviewed scope: explicit first Medium Heineken purchase against complete NB pooled returns.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
do $baseline$
begin
 if md5(pg_get_functiondef('private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure)) <> '5408d6a71ea74587c6ba369ce95edd02'
 or md5(pg_get_functiondef('private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer)'::regprocedure)) <> '118c6ea088f5a8db01e2c2b37084a3d7' then
   raise exception 'First purchase receiving definitions changed; do not apply.';
 end if;
end;
$baseline$;
create table private.first_medium_nb_pool_context(
 tx bigint primary key,actor_id uuid not null,business_id uuid not null,request_id uuid not null,product_id uuid not null,quantity integer not null check(quantity>0)
);
alter table private.first_medium_nb_pool_context enable row level security;
revoke all on private.first_medium_nb_pool_context from public,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.receive_with_other_full_empties(p_business_id uuid, p_request_id uuid, p_product_id uuid, p_crate_type_id uuid, p_count integer, p_expected_pool integer, p_alternate uuid, p_alternate_count integer, p_expected_alternate integer, p_expected_drinks integer, p_business_date date, p_movement_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_brewery text;
  v_crate_name text;
  v_source_name text;
  v_source_before integer;
  v_name text;
  v_pack integer;
  v_current integer;
  v_new integer;
  v_add bigint;
  v_available bigint;
  v_scoped boolean:=false;
begin
  -- Hold the same receiving gates as the existing whole-crate path.
  if private.stock_delivery_depot(p_business_id) is distinct from p_business_id or auth.uid() is null then
    raise exception 'Receiving is not available to this depot owner' using errcode='42501';
  end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'Receiving is not available to this depot owner' using errcode='42501'; end if;
  perform 1 from private.legacy_write_scope_gate where enabled is true for share;
  if not found then raise exception 'Receiving is not available to this depot owner' using errcode='42501'; end if;
  perform 1 from private.business_receiving_gate where enabled is true for share;
  if not found then
    if to_regclass('private.pilot_stock_receive_context') is null then
      raise exception 'Receiving is not available to this depot owner' using errcode='42501';
    end if;
    v_scoped:=private.lock_full_checkout_pilot(p_business_id);
    if not v_scoped then raise exception 'Receiving is not available to this depot owner' using errcode='42501'; end if;
  end if;
  select case c.empty_family when 'NB' then 'NB' when 'International Breweries' then 'IB' when 'Guinness' then 'GN' end,
    concat_ws(' ',p.name,nullif(p.size,'')),p.bottles_per_crate,c.name into v_brewery,v_name,v_pack,v_crate_name
    from public.products p join public.crate_types c on c.business_id=p.business_id and c.id=p.crate_type_id
    where p.business_id=p_business_id and p.id=p_product_id and c.id=p_crate_type_id
      and (p.is_active or (p.purchase_only and p_count>0 and p_alternate_count=0 and exists(
        select 1 from private.first_medium_nb_pool_context x
        where x.tx=txid_current() and x.actor_id=auth.uid() and x.business_id=p_business_id
          and x.request_id=p_request_id and x.product_id=p_product_id and x.quantity=p_count
      ))) and p.bottles_returnable
      and (c.pocket_count is null or c.pocket_count=p.bottles_per_crate)
    for share of p,c;
  if v_brewery is null or p_count is null or p_count<0
    or p_alternate_count is null or p_alternate_count<0 or p_count::bigint+p_alternate_count<1 then
    raise exception 'This drink has no matching brewery return stock' using errcode='22023';
  end if;
  if p_count>0 then
    v_available:=coalesce((private.available_brewery_return_sets(p_business_id)->>v_brewery)::bigint,0);
    if p_expected_pool is null or v_available<>p_expected_pool or p_count>v_available then
      raise exception 'Returned crate counts changed. Review again.' using errcode='22023';
    end if;
  end if;
  if p_alternate_count>0 then
    -- Identified full crates: enforce the exact confirmed IB pair, both
    -- directions. Never infer an exchange from equal pocket count, generic
    -- same-brewery identity, or loose containers; the owner confirms a full set.
    select c.name into v_source_name from public.crate_types c where c.business_id=p_business_id
      and c.id=p_alternate and c.id<>p_crate_type_id and c.empty_family='International Breweries'
      and v_brewery='IB' and
      ((v_crate_name='Trophy crate' and v_pack=12 and c.name='Flying Fish crate' and c.pocket_count=20)
       or (v_crate_name='Flying Fish crate' and v_pack=20 and c.name='Trophy crate' and c.pocket_count=12))
      for share;
    if not found then raise exception 'These identified crates are not exchangeable' using errcode='22023'; end if;
    select quantity into v_source_before from public.empty_crate_stock
      where business_id=p_business_id and crate_type_id=p_alternate for update;
    if not found or v_source_before is distinct from p_expected_alternate or p_alternate_count>v_source_before then
      raise exception 'Exchange crate count changed. Review again.' using errcode='22023';
    end if;
  end if;
  select total_bottles into v_current from public.stock
    where business_id=p_business_id and product_id=p_product_id for update;
  v_current:=coalesce(v_current,0);
  v_add:=(p_count::bigint+p_alternate_count)*v_pack;
  if p_expected_drinks is distinct from v_current or v_add+v_current>2147483647 then
    raise exception 'Stock changed. Review again.' using errcode='22023';
  end if;
  v_new:=(v_add+v_current)::integer;

  if p_count>0 then
    insert into private.stock_delivery_brewery_empties values(p_business_id,p_request_id,p_product_id,v_brewery,p_count);
  end if;
  if p_alternate_count>0 then
    insert into private.purchase_empty_out_context values(txid_current(),auth.uid(),p_business_id,p_alternate,null,p_alternate_count,0);
    update public.empty_crate_stock set quantity=quantity-p_alternate_count
      where business_id=p_business_id and crate_type_id=p_alternate and quantity=v_source_before;
    if not found then raise exception 'Exchange crate count changed. Review again.' using errcode='22023'; end if;
    delete from private.purchase_empty_out_context where tx=txid_current();
    insert into private.stock_delivery_swapped_empties values(p_business_id,p_request_id,p_product_id,p_alternate,p_alternate_count);
  end if;
  if v_scoped then
    insert into private.pilot_stock_receive_context values(txid_current(),auth.uid(),p_business_id,p_movement_id,
      p_product_id,p_crate_type_id,p_count+p_alternate_count,v_add::integer,v_new);
  end if;
  insert into public.stock as current_stock(product_id,business_id,total_bottles)
    values(p_product_id,p_business_id,v_new)
    on conflict(product_id) do update set total_bottles=excluded.total_bottles
    where current_stock.business_id=p_business_id and current_stock.total_bottles=v_current;
  if not found then raise exception 'Stock changed. Review again.' using errcode='22023'; end if;
  insert into private.purchase_only_receive_boundary(tx,actor_id,business_id,product_id,request_id,crate_id,added,stock_after)
  select txid_current(),auth.uid(),p_business_id,p_product_id,p_movement_id,p_crate_type_id,v_add::integer,v_new
  from public.products p where p.business_id=p_business_id and p.id=p_product_id and p.purchase_only and not p.is_active;
  insert into public.stock_movements(
    business_id,product_id,movement_type,quantity_change,resulting_stock,business_date,
    request_id,crates,loose_bottles,bottles_per_crate,product_name,crate_type_id
  ) values (p_business_id,p_product_id,'receive',v_add::integer,v_new,p_business_date,
    p_movement_id,p_count+p_alternate_count,0,v_pack,v_name,p_crate_type_id);
  if v_scoped then
    delete from private.pilot_stock_receive_context where tx=txid_current();
  end if;
  delete from private.purchase_only_receive_boundary where tx=txid_current();
  return jsonb_build_object('stockAfter',v_new,'brewery',v_brewery,'sourceName',v_source_name);
end;
$function$
;
CREATE OR REPLACE FUNCTION private.record_first_medium_nb_pool_purchase(p_business_id uuid, p_request_id uuid, p_catalogue_id uuid, p_received_on date, p_full_crates integer, p_cost_per_crate integer, p_expected_units integer, p_full_empties_out integer, p_expected_nb_returns integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_actor uuid:=auth.uid();
 v_product public.products%rowtype;
 v_map record;
 v_crate uuid;
 v_new uuid:=pg_catalog.gen_random_uuid();
 v_previous private.stock_deliveries%rowtype;
 v_lines jsonb;
 v_result jsonb;
begin
 if v_actor is null or p_business_id is null
  or not coalesce(public.can_receive_business_stock(p_business_id),false) then
   raise exception 'Purchase is not available for this depot' using errcode='42501';
 end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business_id and b.status='active' and b.legacy_singleton is null
   and m.user_id=v_actor and m.member_kind='owner' and m.status='active' for share of m,b;
 if not found then raise exception 'Purchase is not available for this depot' using errcode='42501'; end if;
 if p_request_id is null or p_received_on is null
   or p_received_on>(now() at time zone 'Africa/Lagos')::date or p_received_on<date '0001-01-01'
   or p_full_crates is null or p_full_crates not between 1 and 100000
   or p_cost_per_crate is null or p_cost_per_crate not between 1 and 999999999
   or p_full_empties_out is distinct from p_full_crates or p_expected_nb_returns is null or p_expected_nb_returns<p_full_empties_out then
   raise exception 'Confirm the actual cost, date and complete NB returns sent' using errcode='22023';
 end if;
 select * into v_map from private.first_catalogue_purchase_identity(p_business_id,p_catalogue_id);
 if not found or v_map.bootstrap_code is distinct from 'medium-heineken20' or v_map.units is distinct from p_expected_units then raise exception 'No verified purchase pack for this catalogue drink' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select * into v_previous from private.stock_deliveries where business_id=p_business_id and request_id=p_request_id;
 select * into v_product from public.products where business_id=p_business_id and catalogue_product_id=p_catalogue_id for update;
 if v_previous.request_id is null then
   if v_product.id is not null then raise exception 'This drink is already set up; find it in your purchase list' using errcode='22023'; end if;
   v_crate:=v_map.crate_id;
   if v_crate is not null then
     perform 1 from public.crate_types ct where ct.id=v_crate and ct.business_id=p_business_id
        and not ct.is_legacy and ct.pocket_count=v_map.units and ct.empty_family=v_map.brewery for share;
     if not found then raise exception 'Physical crate changed; review this purchase' using errcode='22023'; end if;
   elsif v_map.bootstrap_code='medium-heineken20' then
     if exists(select 1 from public.crate_types where business_id=p_business_id
         and (lower(btrim(name))='medium heineken crate' or variant=v_map.bootstrap_code)) then
        raise exception 'Verify this depot’s existing Medium Heineken crate first' using errcode='22023';
     end if;
     v_crate:=pg_catalog.gen_random_uuid();
   else
     raise exception 'No verified physical crate for this depot' using errcode='22023';
   end if;
   insert into private.first_purchase_product_context
    values(pg_catalog.txid_current(),v_actor,p_business_id,p_catalogue_id,v_crate,v_new,v_map.name,v_map.units,v_map.brewery);
   if v_map.crate_id is null then
     insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
      values(v_crate,p_business_id,'Medium Heineken crate','NB',20,'medium-heineken20',false);
   end if;
   insert into public.products(id,business_id,catalogue_product_id,name,crate_type_id,bottles_per_crate,
     full_crate_price,bottles_returnable,bottle_type,empty_family,is_active,purchase_only)
      values(v_new,p_business_id,p_catalogue_id,v_map.name,v_crate,v_map.units,0,true,v_map.name,v_map.brewery,false,true)
      returning * into v_product;
   delete from private.first_purchase_product_context where tx=pg_catalog.txid_current();
 end if;
 if v_product.id is null or v_product.bottles_per_crate<>v_map.units or not v_product.bottles_returnable then
   raise exception 'Purchase identity changed; reconcile the original receipt' using errcode='22023';
 end if;
 v_lines:=jsonb_build_array(jsonb_build_object('product_id',v_product.id,'crates',p_full_crates,'full_crates_out',p_full_empties_out,'brewery_returns_out',p_full_empties_out,'expected_brewery_returns',p_expected_nb_returns,
   'cost_per_crate',p_cost_per_crate,'expected_stock',0,'expected_empties',0,'bottles_per_crate',v_map.units,
   'crate_type_id',v_product.crate_type_id,'expects_empties',true));
 insert into private.first_medium_nb_pool_context values(txid_current(),v_actor,p_business_id,p_request_id,v_product.id,p_full_empties_out);
 v_result:=public.record_stock_delivery(p_business_id,p_request_id,p_received_on,v_lines);
 delete from private.first_medium_nb_pool_context where tx=txid_current();
 return v_result;
end $function$
;
create function public.record_first_medium_nb_pool_purchase(
 p_business_id uuid,p_request_id uuid,p_catalogue_id uuid,p_received_on date,
 p_full_crates integer,p_cost_per_crate integer,p_expected_units integer,p_full_empties_out integer,p_expected_nb_returns integer)
returns jsonb language sql security invoker set search_path='' as $$
 select private.record_first_medium_nb_pool_purchase($1,$2,$3,$4,$5,$6,$7,$8,$9);
$$;
revoke all on function private.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer),
 public.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer) from public,anon,authenticated,service_role;
grant execute on function private.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer),
 public.record_first_medium_nb_pool_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer,integer) to authenticated;
commit;
