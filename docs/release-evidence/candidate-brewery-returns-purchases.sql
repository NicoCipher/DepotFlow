-- Install only after customer intake + the brewery return ledger and #352.
-- No historical returns are posted and no existing stock or debt is changed by installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create table private.stock_delivery_brewery_empties (
  business_id uuid not null,
  request_id uuid not null,
  product_id uuid not null,
  brewery text not null check(brewery in ('NB','IB','GN')),
  quantity integer not null check(quantity > 0),
  primary key (business_id,request_id,product_id),
  foreign key (business_id,request_id) references private.stock_deliveries(business_id,request_id)
    deferrable initially deferred,
  foreign key (business_id,product_id) references public.products(business_id,id)
);
alter table private.stock_delivery_brewery_empties enable row level security;
revoke all on private.stock_delivery_brewery_empties from public,anon,authenticated,service_role;

create table private.stock_delivery_swapped_empties (
  business_id uuid not null,
  request_id uuid not null,
  product_id uuid not null,
  source_crate_type_id uuid not null,
  quantity integer not null check(quantity>0),
  primary key (business_id,request_id,product_id),
  foreign key (business_id,request_id) references private.stock_deliveries(business_id,request_id)
    deferrable initially deferred,
  foreign key (business_id,product_id) references public.products(business_id,id),
  foreign key (business_id,source_crate_type_id) references public.crate_types(business_id,id)
);
alter table private.stock_delivery_swapped_empties enable row level security;
revoke all on private.stock_delivery_swapped_empties from public,anon,authenticated,service_role;

create function private.available_brewery_return_sets(p_business_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(t.brewery,t.remaining),'{}'::jsonb)
  from (
    select a.brewery,sum(a.quantity) -
      coalesce((select sum(d.quantity) from private.stock_delivery_brewery_empties d
        where d.business_id=p_business_id and d.brewery=a.brewery),0) remaining
    from private.brewery_surplus_empty_stock a where a.business_id=p_business_id group by a.brewery
  ) t where t.remaining>0;
$$;

-- Internal only: invoked by the validated, depot-serialized shared purchase
-- writer after it has accounted for any matching physical crates on the line.
create function private.receive_with_other_full_empties(
  p_business_id uuid,p_request_id uuid,p_product_id uuid,p_crate_type_id uuid,
  p_count integer,p_expected_pool integer,p_alternate uuid,p_alternate_count integer,p_expected_alternate integer,
  p_expected_drinks integer,p_business_date date,p_movement_id uuid
) returns jsonb language plpgsql set search_path='' as $$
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
      and p.is_active and p.bottles_returnable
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
  insert into public.stock_movements(
    business_id,product_id,movement_type,quantity_change,resulting_stock,business_date,
    request_id,crates,loose_bottles,bottles_per_crate,product_name,crate_type_id
  ) values (p_business_id,p_product_id,'receive',v_add::integer,v_new,p_business_date,
    p_movement_id,p_count+p_alternate_count,0,v_pack,v_name,p_crate_type_id);
  if v_scoped then
    delete from private.pilot_stock_receive_context where tx=txid_current();
  end if;
  return jsonb_build_object('stockAfter',v_new,'brewery',v_brewery,'sourceName',v_source_name);
end;
$$;
revoke all on function private.available_brewery_return_sets(uuid),
  private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)
  from public,anon,authenticated,service_role;

create function pg_temp.return_pool_replace(src text,anchor text,change text)
returns text language plpgsql as $$
begin
  if cardinality(string_to_array(src,anchor))<>2 then
    raise exception 'Expected a single released function anchor: %',left(anchor,75);
  end if;
  return replace(src,anchor,change);
end;
$$;

do $patch$
declare
  overview text:=pg_get_functiondef('public.stock_delivery_overview(uuid)'::regprocedure);
  writer text:=pg_get_functiondef('public.record_stock_delivery(uuid,uuid,date,jsonb)'::regprocedure);
  available text:=pg_get_functiondef('private.owner_brewery_surplus_empty_stock(uuid,boolean,integer)'::regprocedure);
  intake text:=pg_get_functiondef('private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
begin
  overview:=pg_temp.return_pool_replace(overview,
    $a$'businessId',v_id,'recent',v_recent$a$,
    $b$'businessId',v_id,'recent',v_recent,'returnedCrateStock',
      case when p_business_id is not null then private.available_brewery_return_sets(v_id) end$b$);
  available:=pg_temp.return_pool_replace(available,
    $a$coalesce((select jsonb_object_agg(x.brewery,x.quantity) from (
      select a.brewery,sum(a.quantity) as quantity from private.brewery_surplus_empty_stock a
      where a.business_id=p_business_id group by a.brewery
    ) x),'{}'::jsonb)$a$,
    'private.available_brewery_return_sets(p_business_id)');
  writer:=pg_temp.return_pool_replace(writer,'  v_subtotal numeric;',E'  v_subtotal numeric;\n  v_brewery_out integer;\n  v_alternate_out integer;\n  v_alternate_name text;\n  v_exact integer;\n  v_brewery_move uuid;\n  v_brewery_name text;');
  writer:=pg_temp.return_pool_replace(writer,
    'expected_empty_bottles integer, cost_per_crate numeric',
    'expected_empty_bottles integer, brewery_returns_out integer, expected_brewery_returns integer, alternate_crate_id uuid, alternate_crates_out integer,
    expected_alternate_crates integer, cost_per_crate numeric');
  writer:=pg_temp.return_pool_replace(writer,
    '    v_bottles_out:=coalesce(v_item.empty_bottles_out,0);',
    $b$    v_bottles_out:=coalesce(v_item.empty_bottles_out,0);
    v_brewery_out:=coalesce(v_item.brewery_returns_out,0);
    v_alternate_out:=coalesce(v_item.alternate_crates_out,0);
    v_alternate_name:=null;
    v_brewery_move:=null;
    v_brewery_name:=null;$b$);
  writer:=pg_temp.return_pool_replace(writer,
    '       or (v_crates_out>0 and v_item.expected_empties<v_item.crates+v_crates_out)',
    $b$       or v_brewery_out<0 or v_alternate_out<0 or v_brewery_out::bigint+v_alternate_out>v_item.crates
       or (v_brewery_out>0 and (p_business_id is null or not v_item.expects_empties
         or v_item.expected_brewery_returns is null or v_item.expected_brewery_returns<v_brewery_out))
       or (v_brewery_out=0 and v_item.expected_brewery_returns is not null)
       or (v_alternate_out>0 and (p_business_id is null or not v_item.expects_empties or v_item.alternate_crate_id is null
         or v_item.expected_alternate_crates is null or v_item.expected_alternate_crates<v_alternate_out))
       or (v_alternate_out=0 and (v_item.alternate_crate_id is not null or v_item.expected_alternate_crates is not null))
       or (v_crates_out>0 and v_item.expected_empties<v_item.crates-v_brewery_out-v_alternate_out+v_crates_out)$b$);
  writer:=pg_temp.return_pool_replace(writer,
    '    v_line_uuid:=pg_catalog.gen_random_uuid();',
    $b$    v_exact:=(v_item.crates-v_brewery_out-v_alternate_out)::integer;
    v_line_uuid:=pg_catalog.gen_random_uuid();$b$);
  writer:=pg_temp.return_pool_replace(writer,
    '    if v_item.expects_empties and v_item.crates>0 then',
    '    if v_item.expects_empties and v_exact>0 then');
  writer:=pg_temp.return_pool_replace(writer,
    'v_move:=public.receive_business_stock(v_id,v_line_uuid,v_item.product_id,v_item.crates,',
    'v_move:=public.receive_business_stock(v_id,v_line_uuid,v_item.product_id,v_exact,');
  writer:=pg_temp.return_pool_replace(writer,
    '    if not v_item.expects_empties or v_loose>0 then',
    $b$    if v_brewery_out>0 or v_alternate_out>0 then
      v_brewery_move:=pg_catalog.gen_random_uuid();
      v_move:=private.receive_with_other_full_empties(v_id,p_request_id,v_item.product_id,v_item.crate_type_id,
        v_brewery_out,v_item.expected_brewery_returns,v_item.alternate_crate_id,v_alternate_out,
        v_item.expected_alternate_crates,v_expected,p_received_on,v_brewery_move);
      v_alternate_name:=v_move->>'sourceName';
      v_expected:=(v_move->>'stockAfter')::integer;
      v_brewery_name:=v_move->>'brewery';
    end if;
    if not v_item.expects_empties or v_loose>0 then$b$);
  writer:=pg_temp.return_pool_replace(writer,
    $a$'movementRequestId',case when v_item.crates>0 then v_line_uuid end$a$,
    $b$'movementRequestId',case when v_exact>0 then v_line_uuid else v_brewery_move end$b$);
  writer:=pg_temp.return_pool_replace(writer,
    $a$'returnable',v_item.expects_empties));$a$,
    $b$'returnable',v_item.expects_empties) ||
      case when v_brewery_out>0 then pg_catalog.jsonb_build_object('breweryReturnsOut',v_brewery_out,'brewery',v_brewery_name,'breweryMovementRequestId',v_brewery_move) else '{}'::jsonb end ||
      case when v_alternate_out>0 then pg_catalog.jsonb_build_object('alternateCratesOut',v_alternate_out,
        'alternateCrateName',v_alternate_name,'alternateCrateTypeId',v_item.alternate_crate_id,
        'alternateMovementRequestId',v_brewery_move) else '{}'::jsonb end);$b$);

  -- A complete set is physical stock irrespective of what debt it settles.
  -- By size/brand it remains unidentified. Do not post bare crates or loose
  -- bottles to this pool, and never synthesize stock from waived balances.
  intake:=pg_temp.return_pool_replace(intake,
    $a$'bottleCredits',applied,'stockPosted',false);$a$,
    $b$'bottleCredits',applied,'stockPosted',jsonb_array_length(p_complete)>0);$b$);
  intake:=pg_temp.return_pool_replace(intake,
    $a$    values(p_business_id,p_request_id,p_customer_id,actor,p_business_date,request,receipt);
  return receipt;$a$,
    $b$    values(p_business_id,p_request_id,p_customer_id,actor,p_business_date,request,receipt);
  insert into private.brewery_surplus_empty_stock(business_id,intake_request_id,brewery,quantity,actor_id)
    select p_business_id,p_request_id,set_row->>'brewery',(set_row->>'quantity')::integer,actor
    from jsonb_array_elements(p_complete) set_row;
  return receipt;$b$);

  execute overview;
  execute available;
  execute writer;
  execute intake;
end;
$patch$;
commit;
