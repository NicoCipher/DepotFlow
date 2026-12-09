-- Reuse exact-crate receiving for the active single-depot checkout pilot.
-- No stock, cost, supplier, or sales records are changed by installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.pilot_stock_receive_context (
 tx bigint primary key, actor_id uuid not null, business_id uuid not null, request_id uuid not null,
 product_id uuid not null, crate_type_id uuid not null, crates integer not null,
 bottles integer not null, stock_after integer not null
);
alter table private.pilot_stock_receive_context enable row level security;
revoke all on private.pilot_stock_receive_context from public,anon,authenticated,service_role;

create function pg_temp.pilot_receive_replace(src text, anchor text, replacement text)
returns text language plpgsql as $replace$
begin
 if (length(src)-length(replace(src,anchor,'')))/length(anchor)<>1 then
  raise exception 'Expected one stable receiving anchor: %',left(anchor,75);
 end if;
 return replace(src,anchor,replacement);
end;
$replace$;

do $install$
declare
 reader text:=pg_get_functiondef('public.can_receive_business_stock(uuid)'::regprocedure);
 writer text:=pg_get_functiondef('public.receive_business_stock(uuid,uuid,uuid,numeric,integer,integer,integer,uuid,date)'::regprocedure);
 guard text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
begin
 reader:=pg_temp.pilot_receive_replace(reader,
  'and exists(select 1 from private.business_receiving_gate where enabled is true);',
  'and (exists(select 1 from private.business_receiving_gate where enabled is true) or private.full_checkout_pilot_allowed(p_business_id));');
 writer:=pg_temp.pilot_receive_replace(writer,'  v_receipt uuid;',
  E'  v_receipt uuid;\n  v_scoped boolean:=false;');
 writer:=pg_temp.pilot_receive_replace(writer,
  $old$  if not found or not exists(
    select 1 from private.legacy_write_scope_gate where enabled is true
  ) then$old$,
  $new$  if not found then
    v_scoped:=private.lock_full_checkout_pilot(p_business_id);
    if not v_scoped then
      raise exception 'Business stock receiving is not available' using errcode='42501';
    end if;
  end if;
  if not exists(
    select 1 from private.legacy_write_scope_gate where enabled is true
  ) then$new$);
 writer:=pg_temp.pilot_receive_replace(writer,'if p_request_id is null or p_product_id is null or p_business_date is null',
  $new$if p_request_id is null or p_product_id is null or p_business_date is null
     or p_business_date>(pg_catalog.now() at time zone 'Africa/Lagos')::date$new$);
 writer:=pg_temp.pilot_receive_replace(writer,'  update public.empty_crate_stock',
  $new$  if v_scoped then
    insert into private.pilot_stock_receive_context values(
      pg_catalog.txid_current(),v_actor,p_business_id,p_request_id,p_product_id,
      v_product.crate_type_id,p_crates::integer,v_added::integer,(v_stock+v_added)::integer);
  end if;
  update public.empty_crate_stock$new$);
 writer:=pg_temp.pilot_receive_replace(writer,
  $old$  return jsonb_build_object(
    'requestId',p_request_id,'businessId',p_business_id,
    'stock_after',v_stock,'empties_after',v_empties);$old$,
  $new$  if v_scoped then
    delete from private.pilot_stock_receive_context where tx=pg_catalog.txid_current();
  end if;
  return jsonb_build_object(
    'requestId',p_request_id,'businessId',p_business_id,
    'stock_after',v_stock,'empties_after',v_empties);$new$);
 guard:=pg_temp.pilot_receive_replace(guard,'  select g.business_id into v_business',
  $new$  if tg_op in ('INSERT','UPDATE') then
    if tg_table_schema='public' and tg_table_name='empty_crate_stock' and tg_op='UPDATE' then
      if exists(select 1 from private.pilot_stock_receive_context x
        where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
          and old.business_id=new.business_id and x.crate_type_id=new.crate_type_id and old.crate_type_id=new.crate_type_id
          and old.quantity-new.quantity=x.crates) then return new; end if;
    elsif tg_table_schema='public' and tg_table_name='stock' then
      if exists(select 1 from private.pilot_stock_receive_context x
        where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
          and x.product_id=new.product_id and new.total_bottles=x.stock_after) then return new; end if;
    elsif tg_op='INSERT' and tg_table_schema='private' and tg_table_name='stock_receipts' then
      if exists(select 1 from private.pilot_stock_receive_context x
        where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
          and x.request_id=new.request_id and x.product_id=new.product_id and x.crate_type_id=new.crate_type_id
          and x.crates=new.crates and x.stock_after=new.stock_after) then return new; end if;
    elsif tg_op='INSERT' and tg_table_schema='public' and tg_table_name='stock_movements' then
      if new.movement_type='receive' and exists(select 1 from private.pilot_stock_receive_context x
        where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
          and x.request_id=new.request_id and x.product_id=new.product_id and x.crate_type_id=new.crate_type_id
          and x.crates=new.crates and x.bottles=new.quantity_change and x.stock_after=new.resulting_stock) then return new; end if;
    end if;
  end if;
  select g.business_id into v_business$new$);
 execute reader;
 execute writer;
 execute guard;
end;
$install$;
commit;
