-- Apply separately after the existing checkout/deposit release package.
-- Kept out of the automatic migration chain so the frozen package remains replayable.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

-- Separate tenant audit. Never attribute these edits to the legacy singleton.
create table private.depot_crate_selling_price_audit (
  revision uuid primary key default gen_random_uuid(),
  change_no bigint generated always as identity,
  business_id uuid not null references private.businesses(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  actor_id uuid not null references auth.users(id) on delete restrict,
  old_price integer,
  new_price integer not null check (new_price > 0 and new_price % 50 = 0),
  changed_at timestamptz not null default clock_timestamp(),
  check (old_price is distinct from new_price)
);
create index depot_crate_selling_price_audit_latest_idx
  on private.depot_crate_selling_price_audit(business_id, product_id, change_no desc);
alter table private.depot_crate_selling_price_audit enable row level security;
revoke all on private.depot_crate_selling_price_audit from public, anon, authenticated, service_role;

-- Transaction-local proof consumed by the existing guard. Using an internal
-- table rather than a caller-writable GUC prevents a client faking context.
create table private.depot_crate_selling_price_context (
  tx bigint not null,
  business_id uuid not null,
  product_id uuid not null,
  actor_id uuid not null,
  old_price integer,
  new_price integer not null,
  primary key (tx, business_id, product_id)
);
alter table private.depot_crate_selling_price_context enable row level security;
revoke all on private.depot_crate_selling_price_context from public, anon, authenticated, service_role;

create function private.depot_crate_selling_price_context_matches(
  p_business_id uuid, p_product_id uuid, p_old integer, p_new integer
) returns boolean
language sql volatile security invoker set search_path='' as $match$
  select exists (
    select 1 from private.depot_crate_selling_price_context c
    where c.tx=pg_catalog.txid_current() and c.actor_id=auth.uid()
      and c.business_id=p_business_id and c.product_id=p_product_id
      and c.old_price is not distinct from p_old and c.new_price=p_new
  );
$match$;
revoke all on function private.depot_crate_selling_price_context_matches(uuid,uuid,integer,integer)
  from public, anon, authenticated, service_role;

-- Add one tightly scoped case without replacing other features' guard branches.
-- Fail the migration if either splice point has changed; no trigger is disabled.
do $scopes$
declare
  source text;
  guard_anchor constant text := E'\n  select g.business_id into v_business\n';
  history_anchor constant text := E'\n  if new.catalogue_product_id is null or\n';
begin
  select pg_catalog.pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure) into source;
  if pg_catalog.cardinality(pg_catalog.string_to_array(source,guard_anchor))<>2 then
    raise exception 'Unexpected products write guard; rebase crate price migration before applying';
  end if;
  execute pg_catalog.replace(source,guard_anchor,$guard$
  if tg_op='UPDATE' and tg_table_schema='public' and tg_table_name='products' then
    if (pg_catalog.to_jsonb(old)-'full_crate_price') = (pg_catalog.to_jsonb(new)-'full_crate_price')
       and private.depot_crate_selling_price_context_matches(
         new.business_id,new.id,old.full_crate_price,new.full_crate_price
       ) then
      return new;
    end if;
  end if;
$guard$ || guard_anchor);

  select pg_catalog.pg_get_functiondef('private.record_product_selling_price()'::regprocedure) into source;
  if pg_catalog.cardinality(pg_catalog.string_to_array(source,history_anchor))<>2 then
    raise exception 'Unexpected selling-price history trigger; rebase crate price migration before applying';
  end if;
  execute pg_catalog.replace(source,history_anchor,$history$
  if private.depot_crate_selling_price_context_matches(
    new.business_id,new.id,old.full_crate_price,new.full_crate_price
  ) then
    return new;
  end if;
$history$ || history_anchor);
end $scopes$;

create function private.owner_depot_crate_selling_prices(p_business_id uuid)
returns jsonb
language plpgsql stable security definer set search_path='' as $read$
begin
  if auth.uid() is null or not exists (
    select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
      and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
  ) then
    raise exception 'Selling prices unavailable' using errcode='42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',p.id,'name',p.name,'size',p.size,'price',p.full_crate_price,'revision',h.revision
    ) order by p.name,p.size,p.id)
    from public.products p
    join public.crate_types t on t.id=p.crate_type_id and t.business_id=p.business_id
      and not t.is_legacy and t.pocket_count=p.bottles_per_crate
    left join lateral (
      select a.revision from private.depot_crate_selling_price_audit a
      where a.business_id=p.business_id and a.product_id=p.id order by a.change_no desc limit 1
    ) h on true
    where p.business_id=p_business_id and p.is_active and p.bottles_returnable
  ),'[]'::jsonb);
end $read$;

create function private.save_depot_crate_selling_price(
  p_business_id uuid, p_product_id uuid, p_expected_price integer, p_expected_revision uuid, p_price integer
) returns jsonb
language plpgsql volatile security definer set search_path='' as $save$
declare
  v_actor uuid:=auth.uid();
  v_old integer;
  v_revision uuid;
begin
  -- Share locks keep suspension/revocation from interleaving with this write.
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
    and m.user_id=v_actor and m.member_kind='owner' and m.status='active'
  for share of m,b;
  if not found then
    raise exception 'Selling prices unavailable' using errcode='42501';
  end if;
  if p_price is null or p_price<=0 or p_price%50<>0 then
    raise exception 'Enter a positive price in ₦50 steps' using errcode='22023';
  end if;

  -- All reads/writes are for one checked product and cannot drift across depots.
  select p.full_crate_price into v_old
  from public.products p
  join public.crate_types t on t.id=p.crate_type_id and t.business_id=p.business_id
    and not t.is_legacy and t.pocket_count=p.bottles_per_crate
  where p.business_id=p_business_id and p.id=p_product_id and p.is_active and p.bottles_returnable
  for update of p for share of t;
  if not found then
    raise exception 'Drink unavailable' using errcode='42501';
  end if;
  select a.revision into v_revision from private.depot_crate_selling_price_audit a
    where a.business_id=p_business_id and a.product_id=p_product_id order by a.change_no desc limit 1;
  if v_old is distinct from p_expected_price or v_revision is distinct from p_expected_revision then
    raise exception 'Selling price changed; review the current price' using errcode='40001';
  end if;
  if v_old is not distinct from p_price then
    return jsonb_build_object('price',v_old,'revision',v_revision);
  end if;

  insert into private.depot_crate_selling_price_context(tx,business_id,product_id,actor_id,old_price,new_price)
    values(pg_catalog.txid_current(),p_business_id,p_product_id,v_actor,v_old,p_price);
  update public.products set full_crate_price=p_price
    where business_id=p_business_id and id=p_product_id;
  if not found then raise exception 'Could not save the selected drink' using errcode='40001'; end if;
  delete from private.depot_crate_selling_price_context
    where tx=pg_catalog.txid_current() and business_id=p_business_id and product_id=p_product_id;
  insert into private.depot_crate_selling_price_audit(business_id,product_id,actor_id,old_price,new_price)
    values(p_business_id,p_product_id,v_actor,v_old,p_price) returning revision into v_revision;
  return jsonb_build_object('price',p_price,'revision',v_revision);
end $save$;

create function public.owner_depot_crate_selling_prices(p_business_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $body$
  select private.owner_depot_crate_selling_prices(p_business_id);
$body$;

create function public.save_depot_crate_selling_price(
  p_business_id uuid, p_product_id uuid, p_expected_price integer, p_expected_revision uuid, p_price integer
) returns jsonb
language sql volatile security invoker set search_path='' as $body$
  select private.save_depot_crate_selling_price(p_business_id,p_product_id,p_expected_price,p_expected_revision,p_price);
$body$;

revoke all on function private.owner_depot_crate_selling_prices(uuid),
  private.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer),
  public.owner_depot_crate_selling_prices(uuid),
  public.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function private.owner_depot_crate_selling_prices(uuid),
  private.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer),
  public.owner_depot_crate_selling_prices(uuid),
  public.save_depot_crate_selling_price(uuid,uuid,integer,uuid,integer) to authenticated;

commit;
