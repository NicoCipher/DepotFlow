-- Candidate only. No stock is inserted by installing this contract.
begin;
set local lock_timeout='3s';

-- Older crate-based products are unchanged. A missing physical crate is allowed
-- only for a separately typed, known sealed pack, unavailable to Sales.
alter table public.products
 add column sealed_purchase_kind text,
 alter column crate_type_id drop not null,
 add constraint products_sealed_purchase_shape check (
 (sealed_purchase_kind is null and crate_type_id is not null)
 or (sealed_purchase_kind is not null and sealed_purchase_kind in ('carton_cans','pack_bottles') and crate_type_id is null
    and purchase_only and not is_active and not bottles_returnable
    and empty_family is null and bottle_type is null and catalogue_product_id is not null)
 ),
 add constraint products_sealed_purchase_verified_pack
 foreign key(catalogue_product_id,sealed_purchase_kind,bottles_per_crate)
 references private.depot_opening_count_packs(catalogue_id,kind,units);
alter table private.first_purchase_product_context alter column crate_id drop not null, alter column family drop not null;
alter table private.purchase_only_receive_boundary alter column crate_id drop not null;
alter table private.pilot_stock_receive_context alter column crate_type_id drop not null;

create function pg_temp.df_pack_splice(s text,a text,b text)
returns text language plpgsql as $fn$
begin
 if length(s)-length(replace(s,a,''))<>length(a) then
  raise exception 'Sealed purchase writer changed: %',left(a,90);
 end if;
 return replace(s,a,b);
end
$fn$;

do $patch$
declare s text;
begin
 s:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 -- No change to empty-crate or customer branches. Only the existing, exact
 -- actor/depot/product/request stock movement context can authorize this row.
 s:=pg_temp.df_pack_splice(s,
   'and x.request_id=new.request_id and x.product_id=new.product_id and x.crate_type_id=new.crate_type_id' || chr(10) || '          and x.crates=new.crates and x.bottles=new.quantity_change',
   'and x.request_id=new.request_id and x.product_id=new.product_id and x.crate_type_id is not distinct from new.crate_type_id' || chr(10) || '          and x.crates=new.crates and x.bottles=new.quantity_change');
 s:=pg_temp.df_pack_splice(s,$a$  elsif tg_op='INSERT' and tg_table_schema='public' and tg_table_name='products' then
    if new.bottles_returnable and not new.is_active and new.purchase_only$a$,
 $b$  elsif tg_op='INSERT' and tg_table_schema='public' and tg_table_name='products' then
    if new.sealed_purchase_kind in ('carton_cans','pack_bottles') and not new.is_active
      and new.purchase_only and not new.bottles_returnable and new.crate_type_id is null
      and exists(select 1 from private.first_purchase_product_context c
        join private.depot_opening_count_packs pack on pack.catalogue_id=c.catalogue_id
          and pack.kind=new.sealed_purchase_kind and pack.units=c.units
        where c.tx=pg_catalog.txid_current() and c.actor_id=auth.uid() and c.depot_id=new.business_id
          and c.crate_id is null and c.family is null and c.catalogue_id=new.catalogue_product_id
          and c.product_id=new.id and c.product_name=new.name and c.units=new.bottles_per_crate)
    then return new; end if;
    if new.bottles_returnable and not new.is_active and new.purchase_only$b$);
 execute s;

 s:=pg_get_functiondef('private.prevent_removed_shop_drink_receive()'::regprocedure);
 s:=pg_temp.df_pack_splice(s,'and x.request_id=new.request_id and x.crate_id=new.crate_type_id',
   'and x.request_id=new.request_id and x.crate_id is not distinct from new.crate_type_id');
 execute s;

 s:=pg_get_functiondef('public.record_stock_delivery(uuid,uuid,date,jsonb)'::regprocedure);
 s:=pg_temp.df_pack_splice(s,'  v_bottle_type text;',E'  v_bottle_type text;\n  v_sealed_kind text;');
 s:=pg_temp.df_pack_splice(s,'or v_item.bottles_per_crate is null or v_item.crate_type_id is null then',
 $b$or v_item.bottles_per_crate is null
       or (v_item.crate_type_id is null and (p_business_id is null or v_item.expects_empties
         or v_item.expected_empties<>0 or v_crates_out<>0 or v_bottles_out<>0
         or v_brewery_out<>0 or v_alternate_out<>0)) then$b$);
 s:=pg_temp.df_pack_splice(s,'p.bottle_type into v_name,v_bottle_type from public.products p',
   'p.bottle_type,p.sealed_purchase_kind into v_name,v_bottle_type,v_sealed_kind from public.products p');
 s:=pg_temp.df_pack_splice(s,'and p.crate_type_id=v_item.crate_type_id',
 $b$and p.crate_type_id is not distinct from v_item.crate_type_id
        and (v_item.crate_type_id is not null or (p.purchase_only and not p.is_active
          and p.sealed_purchase_kind in ('carton_cans','pack_bottles')))$b$);
 s:=pg_temp.df_pack_splice(s,
   '      case when v_item.full_crates_out is not null then',
   $b$      case when v_sealed_kind is not null then pg_catalog.jsonb_build_object('packKind',v_sealed_kind) else '{}'::jsonb end ||
      case when v_item.full_crates_out is not null then$b$);
 execute s;

 s:=pg_get_functiondef('private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure);
 s:=pg_temp.df_pack_splice(s,$a$and p.kind='crate' and p.units=20)
$function$$a$,
 $b$and p.kind='crate' and p.units=20)
 union all
 select c.name,p.units,null::text,null::uuid,p.kind
 from private.depot_opening_count_packs p join public.product_catalogue c on c.id=p.catalogue_id
 where p.catalogue_id=p_catalogue and p.kind in ('carton_cans','pack_bottles')
$function$$b$);
 execute s;
 
 s:=pg_get_functiondef('private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer)'::regprocedure);
 s:=pg_temp.df_pack_splice(s,' v_crate uuid;',E' v_crate uuid;\n v_sealed boolean;');
 s:=pg_temp.df_pack_splice(s,' perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(''stock-delivery:''||p_business_id::text,0));',
 $b$ v_sealed:=coalesce(v_map.bootstrap_code in ('carton_cans','pack_bottles'),false);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));$b$);
 s:=pg_temp.df_pack_splice(s,'   if v_crate is not null then',
   E'   if v_sealed then\n     v_crate:=null;\n   elsif v_crate is not null then');
 s:=pg_temp.df_pack_splice(s,'   if v_map.crate_id is null then','   if v_map.crate_id is null and not v_sealed then');
 s:=pg_temp.df_pack_splice(s,
   'full_crate_price,bottles_returnable,bottle_type,empty_family,is_active,purchase_only)' || chr(10) || '      values(v_new,p_business_id,p_catalogue_id,v_map.name,v_crate,v_map.units,0,true,v_map.name,v_map.brewery,false,true)',
 $b$full_crate_price,bottles_returnable,bottle_type,empty_family,is_active,purchase_only,sealed_purchase_kind)
      values(v_new,p_business_id,p_catalogue_id,v_map.name,v_crate,v_map.units,0,not v_sealed,
        case when not v_sealed then v_map.name end,v_map.brewery,false,true,
        case when v_sealed then v_map.bootstrap_code end)$b$);
 s:=pg_temp.df_pack_splice(s,'or not v_product.bottles_returnable then',
 $b$or v_product.bottles_returnable=v_sealed
   or (v_sealed and v_product.sealed_purchase_kind is distinct from v_map.bootstrap_code) then$b$);
 s:=pg_temp.df_pack_splice(s,$a$'product_id',v_product.id,'crates',p_full_crates,'full_crates_out',0,$a$,
   $b$'product_id',v_product.id,'crates',p_full_crates,$b$);
 s:=pg_temp.df_pack_splice(s,$a$'crate_type_id',v_product.crate_type_id,'expects_empties',true));$a$,
 $b$'crate_type_id',v_product.crate_type_id,'expects_empties',not v_sealed) ||
   case when v_sealed then '{}'::jsonb else pg_catalog.jsonb_build_object('full_crates_out',0) end);$b$);
 execute s;

 s:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 s:=pg_temp.df_pack_splice(s,$a$'id',p.id,'units',r.units,$a$,
 $b$'id',p.id,'units',r.units,'packKind',case when r.bootstrap_code in ('carton_cans','pack_bottles') then r.bootstrap_code end,$b$);
 s:=pg_temp.df_pack_splice(s,$a$'ready',r.crate_id is not null or (r.bootstrap_code is not null and not exists($a$,
 $b$'ready',r.crate_id is not null or r.bootstrap_code in ('carton_cans','pack_bottles') or
   (r.bootstrap_code is not null and not exists($b$);
 execute s;
end
$patch$;
-- Match hosted behavior: the existing capability helper takes row locks.
alter function private.first_catalogue_purchase_options(uuid) volatile;
alter function public.first_catalogue_purchase_options(uuid) volatile;
commit;
