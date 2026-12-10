-- A delivery groups existing stock receipts without changing their accounting.
begin;
set local lock_timeout='5s';

-- Preserve the existing whole-crate receive rule and add exact loose movement rows.
alter table public.stock_movements
  drop constraint stock_movements_check1,
  add constraint stock_movements_received_quantity_check check (
    movement_type <> 'receive' or quantity_change > 0 and
      ((crates > 0 and loose_bottles = 0) or (crates = 0 and loose_bottles = quantity_change))
  );

create table private.stock_deliveries (
  business_id uuid not null references private.businesses(id) on delete restrict,
  request_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete restrict,
  received_on date not null,
  submitted_lines jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default now(),
  primary key (business_id, request_id)
);
create index stock_deliveries_recent on private.stock_deliveries(business_id, created_at desc);
alter table private.stock_deliveries enable row level security;
revoke all on private.stock_deliveries from public, anon, authenticated, service_role;

-- A null ID means the verified original shop, not the most recent tenant.
create function private.stock_delivery_depot(p_business_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if p_business_id is null then
    if not private.verified_legacy_owner_read() then return null; end if;
    select b.id into v_id from private.businesses b
      join private.legacy_write_scope_gate g on g.business_id=b.id and g.enabled
      join private.business_memberships m on m.business_id=b.id
      where b.legacy_singleton is true and b.status='active'
        and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
      for share of b,g,m;
    return v_id;
  end if;
  if public.can_receive_business_stock(p_business_id) then return p_business_id; end if;
  return null;
end;
$$;
revoke all on function private.stock_delivery_depot(uuid) from public,anon,authenticated,service_role;

create function public.stock_delivery_overview(p_business_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_id uuid:=private.stock_delivery_depot(p_business_id); v_recent jsonb;
begin
  if v_id is null then return null; end if;
  select coalesce(pg_catalog.jsonb_agg(q.receipt order by q.created_at desc,q.request_id),'[]'::jsonb)
  into v_recent
  from (select d.receipt,d.created_at,d.request_id from private.stock_deliveries d
        where d.business_id=v_id order by d.created_at desc,d.request_id limit 12) q;
  return pg_catalog.jsonb_build_object('businessId',v_id,'recent',v_recent);
end;
$$;
revoke all on function public.stock_delivery_overview(uuid) from public,anon,authenticated,service_role;
grant execute on function public.stock_delivery_overview(uuid) to authenticated;

create function public.record_stock_delivery(
  p_business_id uuid, p_request_id uuid, p_received_on date, p_lines jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_id uuid:=private.stock_delivery_depot(p_business_id);
  v_actor uuid:=auth.uid();
  v_previous private.stock_deliveries%rowtype;
  v_item record;
  v_name text;
  v_add bigint;
  v_after integer;
  v_scoped boolean;
  v_move jsonb;
  v_line_uuid uuid;
  v_loose_uuid uuid;
  v_lines jsonb:='[]'::jsonb;
  v_receipt jsonb;
  v_total numeric:=0;
  v_loose integer;
  v_expected integer;
  v_subtotal numeric;
begin
  if v_actor is null or v_id is null then
    raise exception 'Receiving is not available to this depot owner' using errcode='42501';
  end if;
  if p_request_id is null or p_received_on is null
    or p_received_on > (pg_catalog.now() at time zone 'Africa/Lagos')::date
    or p_received_on < date '0001-01-01'
    or pg_catalog.jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Check the delivery date and drinks' using errcode='22023';
  end if;
  if pg_catalog.jsonb_array_length(p_lines) not between 1 and 50
    or pg_catalog.octet_length(p_lines::text)>32000 then
    raise exception 'A delivery needs 1 to 50 different drinks' using errcode='22023';
  end if;
  -- Serialize deliveries per depot. Existing individual stock writers still
  -- perform their own row locks and stock/version checks; any failure rolls back the full delivery.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||v_id::text,0));
  select * into v_previous from private.stock_deliveries where business_id=v_id and request_id=p_request_id;
  if found then
    if v_previous.owner_id is distinct from v_actor
       or v_previous.received_on is distinct from p_received_on
       or v_previous.submitted_lines is distinct from p_lines then
      raise exception 'This delivery was already saved with different details' using errcode='22023';
    end if;
    return v_previous.receipt;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_lines) l
    where pg_catalog.jsonb_typeof(l)<>'object'
  ) then
    raise exception 'Check the drink details' using errcode='22023';
  end if;
  if (select count(distinct l->>'product_id') from pg_catalog.jsonb_array_elements(p_lines) l)
     <> pg_catalog.jsonb_array_length(p_lines) then
    raise exception 'Add each drink once per delivery' using errcode='22023';
  end if;
  for v_item in
    select * from pg_catalog.jsonb_to_recordset(p_lines) as l(
      product_id uuid, crates numeric, loose_bottles integer, cost_per_crate numeric, expected_stock integer,
      expected_empties integer, bottles_per_crate integer, crate_type_id uuid, expects_empties boolean
    ) order by crate_type_id, product_id
  loop
    v_loose:=coalesce(v_item.loose_bottles,0);
    if v_item.crates is null or v_item.crates not between 0 and 2147483647
       or v_item.crates <> pg_catalog.trunc(v_item.crates)
       or v_item.cost_per_crate is null or v_item.cost_per_crate not between 1 and 999999999
       or v_item.cost_per_crate <> pg_catalog.trunc(v_item.cost_per_crate)
       or v_item.crates + v_loose <= 0 or v_loose < 0
       or v_item.bottles_per_crate <= 0 or v_loose >= v_item.bottles_per_crate
       or (v_loose>0 and not v_item.expects_empties)
       or v_item.expected_stock is null or v_item.expected_stock<0 or v_item.expected_empties is null
       or v_item.expects_empties is null
       or v_item.bottles_per_crate is null or v_item.crate_type_id is null then
      raise exception 'Check the crate quantity and cost per crate' using errcode='22023';
    end if;
    select pg_catalog.concat_ws(' ',p.name,nullif(p.size,'')) into v_name from public.products p
      where p.id=v_item.product_id and p.business_id=v_id and p.is_active
        and p.bottles_returnable=v_item.expects_empties
        and p.crate_type_id=v_item.crate_type_id
        and p.bottles_per_crate=v_item.bottles_per_crate
      for share;
    if not found then
      raise exception 'A drink or its crate details changed. Review again.' using errcode='22023';
    end if;
    v_subtotal:=pg_catalog.round((v_item.crates + v_loose::numeric/v_item.bottles_per_crate) * v_item.cost_per_crate,2);
    if v_subtotal>999999999999 or v_item.expected_stock::bigint+v_item.crates*v_item.bottles_per_crate+v_loose>2147483647 then
      raise exception 'Check the quantity and cost' using errcode='22023';
    end if;
    v_line_uuid:=pg_catalog.gen_random_uuid();
    v_loose_uuid:=null;
    v_expected:=v_item.expected_stock;
    if v_item.expects_empties and v_item.crates>0 then
      if p_business_id is null then
        v_move:=public.receive_stock(v_line_uuid,v_item.product_id,v_item.crates,
          v_item.expected_stock,v_item.expected_empties,v_item.bottles_per_crate,v_item.crate_type_id,p_received_on);
      else
        v_move:=public.receive_business_stock(v_id,v_line_uuid,v_item.product_id,v_item.crates,
          v_item.expected_stock,v_item.expected_empties,v_item.bottles_per_crate,v_item.crate_type_id,p_received_on);
      end if;
      if v_move->>'stock_after' is null or v_move->>'empties_after' is null then
        raise exception 'Could not verify the stock receipt' using errcode='22023';
      end if;
      v_expected:=(v_move->>'stock_after')::integer;
    end if;
    if not v_item.expects_empties or v_loose>0 then
      if v_item.expects_empties then
        if v_item.crates=0 and v_item.expected_empties<>0 then
          raise exception 'Loose drinks do not deduct full crates' using errcode='22023';
        end if;
        v_loose_uuid:=pg_catalog.gen_random_uuid();
      end if;
      -- Loose drinks do not deduct a full crate; sealed returnables use the existing writer above.
      -- Use the same pilot's locked write context when the broad gate is off.
      v_scoped:=false;
      if p_business_id is not null then
        perform 1 from private.legacy_write_scope_gate where enabled is true for share;
        if not found then raise exception 'Receiving is not available to this depot owner' using errcode='42501'; end if;
        perform 1 from private.business_receiving_gate where enabled is true for share;
        if not found then
          if pg_catalog.to_regclass('private.pilot_stock_receive_context') is null then
            raise exception 'Receiving is not available to this depot owner' using errcode='42501';
          end if;
          v_scoped:=private.lock_full_checkout_pilot(v_id);
          if not v_scoped then
            raise exception 'Receiving is not available to this depot owner' using errcode='42501';
          end if;
        end if;
      end if;
      if not v_item.expects_empties and v_item.expected_empties<>0 then
        raise exception 'Non-returnable packs do not use empties' using errcode='22023';
      end if;
      select total_bottles into v_after from public.stock
        where business_id=v_id and product_id=v_item.product_id for update;
      v_after:=coalesce(v_after,0);
      v_add:=case when v_item.expects_empties then v_loose else v_item.crates::bigint*v_item.bottles_per_crate end;
      if v_after<>v_expected or v_add+v_after>2147483647 then
        raise exception 'Stock changed. Review again.' using errcode='22023';
      end if;
      v_after:=(v_after+v_add)::integer;
      if v_scoped then
        insert into private.pilot_stock_receive_context values(
          pg_catalog.txid_current(),v_actor,v_id,coalesce(v_loose_uuid,v_line_uuid),v_item.product_id,
          v_item.crate_type_id,case when v_item.expects_empties then 0 else v_item.crates::integer end,v_add::integer,v_after
        );
      end if;
      insert into public.stock(product_id,business_id,total_bottles)
        values(v_item.product_id,v_id,v_after)
        on conflict(product_id) do update set total_bottles=excluded.total_bottles
        where public.stock.business_id=v_id and public.stock.total_bottles=v_expected;
      if not found then raise exception 'Stock changed. Review again.' using errcode='22023'; end if;
      insert into public.stock_movements(
        business_id,product_id,movement_type,quantity_change,resulting_stock,business_date,
        request_id,crates,loose_bottles,bottles_per_crate,product_name,crate_type_id
      ) values (
        v_id,v_item.product_id,'receive',v_add::integer,v_after,p_received_on,coalesce(v_loose_uuid,v_line_uuid),
        case when v_item.expects_empties then 0 else v_item.crates::integer end,v_loose,v_item.bottles_per_crate,v_name,v_item.crate_type_id
      );
      if v_scoped then
        delete from private.pilot_stock_receive_context where tx=pg_catalog.txid_current();
      end if;
    end if;
    v_total:=v_total+v_subtotal;
    v_lines:=v_lines||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'productId',v_item.product_id,'name',v_name,'crates',v_item.crates,
      'costPerCrate',v_item.cost_per_crate,'subtotal',pg_catalog.trim_scale(v_subtotal),'looseBottles',v_loose,
      'movementRequestId',case when v_item.crates>0 then v_line_uuid end,'looseMovementRequestId',v_loose_uuid,'bottlesPerCrate',v_item.bottles_per_crate,'returnable',v_item.expects_empties));
  end loop;
  -- Preserve historical costs; never overwrite selling prices or the product's global cost.
  v_receipt:=pg_catalog.jsonb_build_object('id',p_request_id,'receivedOn',p_received_on,
    'total',pg_catalog.trim_scale(v_total),'lines',v_lines);
  insert into private.stock_deliveries(business_id,request_id,owner_id,received_on,submitted_lines,receipt)
    values(v_id,p_request_id,v_actor,p_received_on,p_lines,v_receipt);
  return v_receipt;
end;
$$;
revoke all on function public.record_stock_delivery(uuid,uuid,date,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_stock_delivery(uuid,uuid,date,jsonb) to authenticated;
commit;
