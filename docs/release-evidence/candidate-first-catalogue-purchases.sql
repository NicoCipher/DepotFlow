-- Scoped first purchases: Medium Heineken and Life. No stock updates run at release.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
-- Isolated candidate only. The historical default is unchanged when the new field is absent.
create function pg_temp.df_require_exact_splice(src text, anchor text, replace_with text)
returns text language plpgsql as $$
begin
 if (length(src)-length(replace(src,anchor,'')))/length(anchor)<>1 then
   raise exception 'Manual review needed for purchase writer anchor: %',left(anchor,95);
 end if;
 return replace(src,anchor,replace_with);
end $$;
do $change$
declare s text:=pg_get_functiondef('public.record_stock_delivery(uuid,uuid,date,jsonb)'::regprocedure);
begin
 s:=pg_temp.df_require_exact_splice(s,'  v_exact integer;',E'  v_exact integer;\n  v_full_out integer;\n  v_unexchanged integer;');
 s:=pg_temp.df_require_exact_splice(s,
   'expected_empty_bottles integer, brewery_returns_out integer,',
   'expected_empty_bottles integer, full_crates_out numeric, brewery_returns_out integer,');
 s:=pg_temp.df_require_exact_splice(s,
   '       or v_brewery_out<0 or v_alternate_out<0 or v_brewery_out::bigint+v_alternate_out>v_item.crates',
   $b$       or (v_item.full_crates_out is not null and (p_business_id is null or not v_item.expects_empties
         or v_item.full_crates_out<>pg_catalog.trunc(v_item.full_crates_out)
         or v_item.full_crates_out not between 0 and v_item.crates))
       or v_brewery_out<0 or v_alternate_out<0
       or v_brewery_out::bigint+v_alternate_out>coalesce(v_item.full_crates_out,v_item.crates)$b$);
 s:=pg_temp.df_require_exact_splice(s,
   'v_item.expected_empties<v_item.crates-v_brewery_out-v_alternate_out+v_crates_out',
   'v_item.expected_empties<coalesce(v_item.full_crates_out,v_item.crates)-v_brewery_out-v_alternate_out+v_crates_out');
 s:=pg_temp.df_require_exact_splice(s,
   '    v_exact:=(v_item.crates-v_brewery_out-v_alternate_out)::integer;',
   $b$    v_full_out:=coalesce(v_item.full_crates_out,v_item.crates)::integer;
    v_exact:=v_full_out-v_brewery_out-v_alternate_out;
    v_unexchanged:=v_item.crates::integer-v_full_out;$b$);
 s:=pg_temp.df_require_exact_splice(s,
   '    if not v_item.expects_empties or v_loose>0 then',
   '    if not v_item.expects_empties or v_loose>0 or v_unexchanged>0 then');
 s:=pg_temp.df_require_exact_splice(s,
   'if v_item.crates=0 and v_crates_out=0 and v_item.expected_empties<>0 then',
   'if v_full_out=0 and v_crates_out=0 and v_item.expected_empties<>0 then');
 s:=pg_temp.df_require_exact_splice(s,
   'v_add:=case when v_item.expects_empties then v_loose else v_item.crates::bigint*v_item.bottles_per_crate end;',
   'v_add:=case when v_item.expects_empties then v_unexchanged::bigint*v_item.bottles_per_crate+v_loose else v_item.crates::bigint*v_item.bottles_per_crate end;');
 s:=pg_temp.df_require_exact_splice(s,
   'v_item.crate_type_id,case when v_item.expects_empties then 0 else v_item.crates::integer end,v_add::integer,v_after',
   'v_item.crate_type_id,case when v_item.expects_empties then v_unexchanged else v_item.crates::integer end,v_add::integer,v_after');
 s:=pg_temp.df_require_exact_splice(s,
   'case when v_item.expects_empties then 0 else v_item.crates::integer end,v_loose,v_item.bottles_per_crate,v_name,v_item.crate_type_id',
   'case when v_item.expects_empties then v_unexchanged else v_item.crates::integer end,v_loose,v_item.bottles_per_crate,v_name,v_item.crate_type_id');
 s:=pg_temp.df_require_exact_splice(s,
   $a$'movementRequestId',case when v_exact>0 then v_line_uuid else v_brewery_move end$a$,
   $b$'movementRequestId',case when v_exact>0 then v_line_uuid
        when v_brewery_move is not null then v_brewery_move when v_unexchanged>0 then v_loose_uuid end$b$);
 s:=pg_temp.df_require_exact_splice(s,
   $a$case when v_brewery_out>0 then pg_catalog.jsonb_build_object('breweryReturnsOut'$a$,
   $b$case when v_item.full_crates_out is not null then pg_catalog.jsonb_build_object('fullCratesOut',v_full_out) else '{}'::jsonb end ||
      case when v_brewery_out>0 then pg_catalog.jsonb_build_object('breweryReturnsOut'$b$);
 execute s;
end $change$;
-- Staged read-only identity contract for subsequent shared first-purchase writer.
-- No opportunistic matches by names/pockets. A fallback count is not a crate identity.
create function private.first_catalogue_purchase_identity(p_depot uuid,p_catalogue uuid)
returns table(name text,units integer,brewery text,crate_id uuid,bootstrap_code text)
language sql stable set search_path='' as $map$
 with eligible as (
   select c.id,c.name,o.pockets,o.crate_code,o.version,t.brewery, 
     coalesce((select count(*)=1 from private.depot_crate_reference_links l
       join public.crate_types ct on (ct.id,ct.business_id)=(l.crate_type_id,l.business_id)
       join private.crate_reference_types old on (old.version,old.code)=(l.version,l.crate_code)
       where l.business_id=p_depot and l.crate_code=o.crate_code
        and not ct.is_legacy and ct.pocket_count=o.pockets and ct.empty_family=t.brewery
        and old.pockets=o.pockets and old.brewery=t.brewery),false) only_one,
     (select ct.id from private.depot_crate_reference_links l
       join public.crate_types ct on (ct.id,ct.business_id)=(l.crate_type_id,l.business_id)
       join private.crate_reference_types old on (old.version,old.code)=(l.version,l.crate_code)
       where l.business_id=p_depot and l.crate_code=o.crate_code
        and not ct.is_legacy and ct.pocket_count=o.pockets and ct.empty_family=t.brewery
        and old.pockets=o.pockets and old.brewery=t.brewery
       order by l.version desc,ct.id limit 1) linked
   from public.product_catalogue c join private.depot_opening_count_options() o on o.catalogue_id=c.id
   left join private.crate_reference_types t on (t.version,t.code)=(o.version,o.crate_code)
   where c.id=p_catalogue
 )
 select e.name,e.pockets,e.brewery,e.linked,null::text from eligible e
 where e.only_one and (e.name,e.pockets,e.crate_code) in
  (('Life',12,'nb12'))
 union all
 select e.name,e.pockets,'NB',null::uuid,'medium-heineken20' from eligible e
 join public.product_catalogue c on c.id=e.id
 where c.name='Medium Heineken' and c.manufacturer='NB' and e.pockets=20 and e.crate_code is null
   and exists(select 1 from private.depot_opening_count_packs p where p.catalogue_id=c.id and p.kind='crate' and p.units=20)
$map$;
revoke all on function private.first_catalogue_purchase_identity(uuid,uuid) from public,anon,authenticated,service_role;
-- Synthetic implementation proof. No production release or data changes are authorized.
alter table public.products add column purchase_only boolean not null default false,
  add constraint products_purchase_only_not_saleable
    check(not purchase_only or (business_id is not null and not is_active and full_crate_price=0
      and num_nonnulls(half_crate_price,quarter_crate_price,bottle_price)=0));
create table private.first_purchase_product_context (
  tx bigint primary key, actor_id uuid not null, depot_id uuid not null,
  catalogue_id uuid not null, crate_id uuid not null, product_id uuid not null,
  product_name text not null, units integer not null, family text not null
);
alter table private.first_purchase_product_context enable row level security;
revoke all on private.first_purchase_product_context from public,anon,authenticated,service_role;
do $trusted_insert$
declare s text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 anchor text:='  select g.business_id into v_business';
 addition text:=$code$
  if tg_op='INSERT' and tg_table_schema='public' and tg_table_name='crate_types' then
    if new.name='Medium Heineken crate' and new.pocket_count=20 and new.empty_family='NB'
       and new.variant='medium-heineken20' and not new.is_legacy
       and exists(select 1 from private.first_purchase_product_context c where c.tx=pg_catalog.txid_current()
         and c.actor_id=auth.uid() and c.depot_id=new.business_id and c.crate_id=new.id) then return new; end if;
  elsif tg_op='INSERT' and tg_table_schema='public' and tg_table_name='products' then
    if new.bottles_returnable and not new.is_active and new.purchase_only
       and exists(select 1 from private.first_purchase_product_context c where c.tx=pg_catalog.txid_current()
         and c.actor_id=auth.uid() and c.depot_id=new.business_id and c.crate_id=new.crate_type_id
         and c.catalogue_id=new.catalogue_product_id and c.product_id=new.id
         and c.product_name=new.name and c.product_name=new.bottle_type and c.units=new.bottles_per_crate
         and c.family=new.empty_family) then return new; end if;
  end if;
$code$;
begin
 if (length(s)-length(replace(s,anchor,'')))/length(anchor)<>1 then raise exception 'Guard drift'; end if;
 execute replace(s,anchor,addition||anchor);
end $trusted_insert$;

create table private.purchase_only_receive_boundary (
  tx bigint primary key, actor_id uuid not null, business_id uuid not null,
  product_id uuid not null, request_id uuid not null, crate_id uuid not null,
  added integer not null, stock_after integer not null
);
alter table private.purchase_only_receive_boundary enable row level security;
revoke all on private.purchase_only_receive_boundary from public,anon,authenticated,service_role;
do $removed_fence$
declare s text:=pg_get_functiondef('private.prevent_removed_shop_drink_receive()'::regprocedure);
 a text:=E'    if not found or v_active is distinct from true then\n      raise exception';
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Removed-drink guard drift'; end if;
 execute replace(s,a,$b$    if not found or v_active is distinct from true then
      if exists(select 1 from private.purchase_only_receive_boundary x
        join public.products p on p.id=x.product_id and p.business_id=x.business_id and p.purchase_only and not p.is_active
        where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid()
          and x.business_id=new.business_id and x.product_id=new.product_id
          and x.request_id=new.request_id and x.crate_id=new.crate_type_id
          and x.added=new.quantity_change and x.stock_after=new.resulting_stock
      ) then return new; end if;
      raise exception$b$);
end $removed_fence$;

-- The standard delivery request adds only a separately unavailable-for-sale product owned by this depot.
do $del$
declare s text:=pg_get_functiondef('public.record_stock_delivery(uuid,uuid,date,jsonb)'::regprocedure);
 a text:='where p.id=v_item.product_id and p.business_id=v_id and p.is_active';
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Purchase product guard drift'; end if;
 s:=replace(s,a,'where p.id=v_item.product_id and p.business_id=v_id and (p.is_active or (p_business_id is not null and p.purchase_only))');
 a:='      insert into public.stock_movements(';
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Purchase movement guard drift'; end if;
 s:=replace(s,a,$b$      insert into private.purchase_only_receive_boundary(tx,actor_id,business_id,product_id,request_id,crate_id,added,stock_after)
        select pg_catalog.txid_current(),v_actor,v_id,v_item.product_id,coalesce(v_loose_uuid,v_line_uuid),
          v_item.crate_type_id,v_add::integer,v_after from public.products p
        where p.id=v_item.product_id and p.business_id=v_id and p.purchase_only and not p.is_active;
      insert into public.stock_movements($b$);
 a:='      if v_scoped then' || chr(10) || '        delete from private.pilot_stock_receive_context';
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Purchase movement cleanup drift'; end if;
 s:=replace(s,a,$b$      delete from private.purchase_only_receive_boundary where tx=pg_catalog.txid_current();
      if v_scoped then
        delete from private.pilot_stock_receive_context$b$);
 execute s;
end $del$;

-- Verified first receipts only; no operative exchange is inferred and no selling price is invented.
create function private.record_first_catalogue_purchase(
 p_business_id uuid, p_request_id uuid, p_catalogue_id uuid, p_received_on date,
 p_full_crates integer, p_cost_per_crate integer, p_expected_units integer, p_full_empties_out integer
) returns jsonb language plpgsql volatile security definer set search_path=''
as $first$
declare
 v_actor uuid:=auth.uid();
 v_product public.products%rowtype;
 v_map record;
 v_crate uuid;
 v_new uuid:=pg_catalog.gen_random_uuid();
 v_previous private.stock_deliveries%rowtype;
 v_lines jsonb;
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
   or p_full_empties_out is distinct from 0 then
   raise exception 'Confirm the purchase quantity, actual cost, date and that no empties went out' using errcode='22023';
 end if;
 select * into v_map from private.first_catalogue_purchase_identity(p_business_id,p_catalogue_id);
 if not found or v_map.units is distinct from p_expected_units then raise exception 'No verified purchase pack for this catalogue drink' using errcode='22023'; end if;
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
 v_lines:=jsonb_build_array(jsonb_build_object('product_id',v_product.id,'crates',p_full_crates,'full_crates_out',0,
   'cost_per_crate',p_cost_per_crate,'expected_stock',0,'expected_empties',0,'bottles_per_crate',v_map.units,
   'crate_type_id',v_product.crate_type_id,'expects_empties',true));
 return public.record_stock_delivery(p_business_id,p_request_id,p_received_on,v_lines);
end $first$;
create function public.record_first_catalogue_purchase(
 p_business_id uuid,p_request_id uuid,p_catalogue_id uuid,p_received_on date,
 p_full_crates integer,p_cost_per_crate integer,p_expected_units integer,p_full_empties_out integer
) returns jsonb language sql volatile security invoker set search_path=''
as $first$ select private.record_first_catalogue_purchase(p_business_id,p_request_id,p_catalogue_id,p_received_on,p_full_crates,p_cost_per_crate,p_expected_units,p_full_empties_out); $first$;
revoke all on function private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer),
 public.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer) from public,anon,authenticated,service_role;
grant execute on function private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer),
 public.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer) to authenticated;
-- Read capability only. A count hint or differently scoped crate never enables receiving.
-- can_receive_business_stock takes FOR SHARE locks on the owner membership and
-- depot. VOLATILE lets a PostgREST POST acquire those locks without changing data.
create function private.first_catalogue_purchase_options(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $read$
begin
 if p_business_id is null or not coalesce(public.can_receive_business_stock(p_business_id),false)
  or not exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
   where b.id=p_business_id and b.status='active' and b.legacy_singleton is null
     and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active')
 then raise exception 'Purchases are not available for this depot' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'units',r.units,
   'alreadySetUp',exists(select 1 from public.products d where d.business_id=p_business_id and d.catalogue_product_id=p.id),
   'ready',r.crate_id is not null or (r.bootstrap_code is not null and not exists(
       select 1 from public.crate_types ct where ct.business_id=p_business_id
         and (lower(btrim(ct.name))='medium heineken crate' or ct.variant=r.bootstrap_code))))
    order by p.id),'[]'::jsonb)
 from public.product_catalogue p
 cross join lateral private.first_catalogue_purchase_identity(p_business_id,p.id) r);
end;
$read$;
create function public.first_catalogue_purchase_options(p_business_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $api$
 select private.first_catalogue_purchase_options(p_business_id);
$api$;
revoke all on function public.first_catalogue_purchase_options(uuid),
 private.first_catalogue_purchase_options(uuid) from public,anon,authenticated,service_role;
grant execute on function public.first_catalogue_purchase_options(uuid),
 private.first_catalogue_purchase_options(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
