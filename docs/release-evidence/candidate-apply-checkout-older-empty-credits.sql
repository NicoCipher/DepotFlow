-- #130 candidate only. Internal checkout step; cannot commit without its
-- deferred matching sale-and-receipt constraint.
begin;
create table private.checkout_older_empty_credit_context (
  tx bigint not null, business_id uuid not null, request_id uuid not null,
  customer_id uuid not null, actor_id uuid not null, kind text not null check(kind in ('bottle','crate')),
  physical_type text not null, expected_count integer not null,
  remaining_count integer not null check(remaining_count>=0 and remaining_count<expected_count),
  primary key(tx,business_id,customer_id,kind,physical_type),
  foreign key (business_id,request_id) references private.checkout_older_empty_credit_intents(business_id,request_id)
);
alter table private.checkout_older_empty_credit_context enable row level security;
revoke all on private.checkout_older_empty_credit_context from public,anon,authenticated,service_role;

do $splice$
declare
  source text := pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor constant text := '  if tg_table_schema=''public'' and tg_table_name=''stock_movements'' and tg_op=''INSERT'' then';
  additional constant text := $body$
  if tg_table_schema='public' and tg_op='UPDATE' and tg_table_name in ('bottle_obligations','crate_obligations') then
    if old.business_id=new.business_id and old.customer_id=new.customer_id
      and exists(
        select 1 from private.checkout_older_empty_credit_context c
        where c.tx=txid_current() and c.actor_id=auth.uid()
          and c.business_id=new.business_id and c.customer_id=new.customer_id
          and c.expected_count=old.quantity and c.remaining_count=new.quantity
          and c.kind=case tg_table_name when 'crate_obligations' then 'crate' else 'bottle' end
          and c.physical_type=case c.kind when 'crate' then to_jsonb(new)->>'crate_type_id' else to_jsonb(new)->>'bottle_type' end
          and c.physical_type=case c.kind when 'crate' then to_jsonb(old)->>'crate_type_id' else to_jsonb(old)->>'bottle_type' end
      )
    then return new; end if;
  end if;

  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE') and tg_table_name='empty_crate_stock' then
    if exists(
      select 1 from private.checkout_older_empty_credit_context c
      where c.tx=txid_current() and c.actor_id=auth.uid()
        and c.business_id=new.business_id and c.kind='crate'
        and c.physical_type=new.crate_type_id::text
        and case when tg_op='INSERT' then new.quantity=(c.expected_count-c.remaining_count)
          else old.business_id is not distinct from new.business_id
            and old.crate_type_id is not distinct from new.crate_type_id
            and old.crate_type is not distinct from new.crate_type
            and new.quantity=old.quantity+(c.expected_count-c.remaining_count) end
    ) then return new; end if;
  end if;
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE') and tg_table_name='empty_bottle_stock' then
    if exists(
      select 1 from private.checkout_older_empty_credit_context c
      where c.tx=txid_current() and c.actor_id=auth.uid()
        and c.business_id=new.business_id and c.kind='bottle'
        and c.physical_type=new.bottle_type
        and case when tg_op='INSERT' then new.quantity=(c.expected_count-c.remaining_count)
          else old.business_id is not distinct from new.business_id
            and old.bottle_type is not distinct from new.bottle_type
            and old.stock_id is not distinct from new.stock_id
            and new.quantity=old.quantity+(c.expected_count-c.remaining_count) end
    ) then return new; end if;
  end if;

$body$;
begin
  if length(source)-length(replace(source,anchor,''))<>length(anchor) then
    raise exception 'Checkout credit guard could not locate one exact insertion point';
  end if;
  execute replace(source,anchor,additional||anchor);
end;
$splice$;

create function private.apply_checkout_older_empty_credits(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_credits jsonb
) returns jsonb
language plpgsql volatile security definer set search_path=''
as $apply$
declare
  v_plan jsonb;
  v_item jsonb;
  v_actor uuid := auth.uid();
  v_kind text;
  v_type text;
  v_before integer;
  v_after integer;
  v_credited integer;
  v_updated integer;
begin
  v_plan := private.lock_checkout_older_empty_credits(p_business_id,p_customer_id,p_request_id,p_credits);
  if v_plan='[]'::jsonb then return v_plan; end if;
  insert into private.checkout_older_empty_credit_intents(business_id,request_id,customer_id,actor_id,credits)
    values(p_business_id,p_request_id,p_customer_id,v_actor,v_plan);
  for v_item in select value from jsonb_array_elements(v_plan) loop
    v_kind := v_item->>'kind'; v_type := v_item->>'type';
    v_before := (v_item->>'before')::int; v_after := (v_item->>'remainingBeforeTodaySale')::int;
    v_credited := v_before - v_after;
    insert into private.checkout_older_empty_credit_context
    values(txid_current(),p_business_id,p_request_id,p_customer_id,v_actor,v_kind,v_type,v_before,v_after);
    if v_kind='bottle' then
      update public.bottle_obligations set quantity=v_after
        where business_id=p_business_id and customer_id=p_customer_id and bottle_type=v_type and quantity=v_before;
    else
      update public.crate_obligations set quantity=v_after
        where business_id=p_business_id and customer_id=p_customer_id and crate_type_id=v_type::uuid and quantity=v_before;
    end if;
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'Earlier empties owed changed' using errcode='40001'; end if;
    if v_kind='bottle' then
      insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
        values(p_business_id,v_type,v_credited)
      on conflict(business_id,bottle_type) do update
        set quantity=public.empty_bottle_stock.quantity+excluded.quantity;
    else
      insert into public.empty_crate_stock(business_id,crate_type,crate_type_id,quantity)
        select p_business_id,t.name,t.id,v_credited
        from public.crate_types t
        where t.business_id=p_business_id and t.id=v_type::uuid and not t.is_legacy
      on conflict(crate_type_id) do update
        set quantity=public.empty_crate_stock.quantity+excluded.quantity
        where public.empty_crate_stock.business_id=p_business_id;
    end if;
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'Could not post accepted empty return to depot stock' using errcode='23514'; end if;
    delete from private.checkout_older_empty_credit_context
      where tx=txid_current() and business_id=p_business_id and customer_id=p_customer_id
        and kind=v_kind and physical_type=v_type;
  end loop;
  return v_plan;
end;
$apply$;
revoke all on function private.apply_checkout_older_empty_credits(uuid,uuid,uuid,jsonb)
from public,anon,authenticated,service_role;
commit;
