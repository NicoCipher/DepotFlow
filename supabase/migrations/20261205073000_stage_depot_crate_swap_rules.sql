-- Stage depot-owned directional exchange rules. No seed data and no sales activation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_crate_rule_edit_gate (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into private.depot_crate_rule_edit_gate(singleton) values (true);
alter table private.depot_crate_rule_edit_gate enable row level security;
revoke all on private.depot_crate_rule_edit_gate from public,anon,authenticated,service_role;

alter policy owner_read on public.crate_swap_rules using (
  private.can_read_legacy_customer(business_id)
  or private.can_manage_new_customer(business_id)
);

-- Preserve the original shop writer and all other operational guards.
do $extend$
declare
  source text:=pg_catalog.pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor constant text:=E'\n  v_actor := auth.uid();\n  -- Lock the authorization rows until the write transaction completes.';
  branch constant text:=$branch$
  if tg_table_schema='public' and tg_table_name='crate_swap_rules'
     and tg_op in ('INSERT','DELETE') then
    declare
      depot_id uuid;
    begin
      if tg_op='INSERT' then depot_id:=new.business_id;
      else depot_id:=old.business_id; end if;
      if depot_id is not null and depot_id is distinct from v_business then
        perform 1 from private.depot_crate_rule_edit_gate where enabled for share;
        if not found then
          raise exception 'Depot crate rule editing is disabled' using errcode='42501';
        end if;
        perform 1 from private.business_sales_gate where not enabled for share;
        if not found then
          raise exception 'Depot crate rule editing requires sales to be paused' using errcode='42501';
        end if;
        perform 1 from private.business_memberships m
        join private.businesses b on b.id=m.business_id
        where b.id=depot_id and b.legacy_singleton is null and b.status in ('setup','active')
          and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
        for share of m,b;
        if not found then
          raise exception 'Depot crate rules are not available' using errcode='42501';
        end if;
        if tg_op='DELETE' then return old; end if;
        return new;
      end if;
    end;
  end if;
$branch$;
begin
  if source is null or (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1
     or strpos(source,'private.depot_crate_rule_edit_gate')<>0 then
    raise exception 'Unexpected crate write guard; review the deployed schema';
  end if;
  execute replace(source,anchor,branch||anchor);
end;
$extend$;

-- Owner sends the list last viewed and the desired list. Serialize updates to
-- the same owed crate, then reject stale edits rather than overwrite them.
create function public.set_depot_crate_swap_rules(
  p_business_id uuid,p_owed_crate_type_id uuid,
  p_expected_returned_ids uuid[],p_returned_ids uuid[]
) returns uuid[]
language plpgsql volatile security definer set search_path=''
as $rules$
declare
  v_legacy uuid;
  v_prior uuid[];
  v_expected uuid[];
  v_desired uuid[];
  v_returned uuid;
begin
  select g.business_id into v_legacy from private.legacy_write_scope_gate g
    where g.enabled for share;
  if v_legacy is null or p_business_id is null or p_business_id=v_legacy then
    raise exception 'Depot crate rules are not available' using errcode='42501';
  end if;
  perform 1 from private.depot_crate_rule_edit_gate where enabled for share;
  if not found then
    raise exception 'Depot crate rule editing is disabled' using errcode='42501';
  end if;
  perform 1 from private.business_sales_gate where not enabled for share;
  if not found then
    raise exception 'Depot crate rule editing requires sales to be paused' using errcode='42501';
  end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where b.id=p_business_id and b.legacy_singleton is null and b.status in ('setup','active')
      and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
    for share of m,b;
  if not found then
    raise exception 'Depot crate rules are not available' using errcode='42501';
  end if;

  if p_owed_crate_type_id is null or p_expected_returned_ids is null or p_returned_ids is null
      or pg_catalog.cardinality(p_expected_returned_ids)>500 or pg_catalog.cardinality(p_returned_ids)>500
      or exists(select 1 from pg_catalog.unnest(p_expected_returned_ids||p_returned_ids) u(id)
                where id is null or id=p_owed_crate_type_id) then
    raise exception 'Choose exact replacement crates' using errcode='22023';
  end if;
  perform 1 from public.crate_types where business_id=p_business_id and id=p_owed_crate_type_id
    and not is_legacy for no key update;
  if not found then
    raise exception 'Choose exact crate types from this depot' using errcode='22023';
  end if;
  select coalesce(pg_catalog.array_agg(distinct id order by id),'{}') into v_desired
    from pg_catalog.unnest(p_returned_ids) u(id);
  select coalesce(pg_catalog.array_agg(distinct id order by id),'{}') into v_expected
    from pg_catalog.unnest(p_expected_returned_ids) u(id);
  foreach v_returned in array v_desired loop
    perform 1 from public.crate_types where business_id=p_business_id and id=v_returned
      and not is_legacy for key share;
    if not found then
      raise exception 'Choose exact crate types from this depot' using errcode='22023';
    end if;
  end loop;
  select coalesce(pg_catalog.array_agg(returned_crate_type_id order by returned_crate_type_id),'{}')
    into v_prior from public.crate_swap_rules
    where business_id=p_business_id and owed_crate_type_id=p_owed_crate_type_id;
  if v_prior=v_desired then return v_prior; end if;
  if v_prior<>v_expected then
    raise exception 'Crate rules changed; reload before saving' using errcode='40001';
  end if;

  delete from public.crate_swap_rules
    where business_id=p_business_id and owed_crate_type_id=p_owed_crate_type_id
      and not (returned_crate_type_id=any(v_desired));
  insert into public.crate_swap_rules(business_id,owed_crate_type_id,returned_crate_type_id)
    select p_business_id,p_owed_crate_type_id,id from pg_catalog.unnest(v_desired) u(id)
    where not (id=any(v_prior));
  return v_desired;
end;
$rules$;
revoke all on function public.set_depot_crate_swap_rules(uuid,uuid,uuid[],uuid[])
  from public,anon,authenticated,service_role;
grant execute on function public.set_depot_crate_swap_rules(uuid,uuid,uuid[],uuid[]) to authenticated;
commit;
