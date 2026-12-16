-- Rehearsal only. No reminders are seeded and no product price changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

create table private.depot_retail_price_reminders (
  business_id uuid not null references private.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (business_id,product_id)
);
alter table private.depot_retail_price_reminders enable row level security;
revoke all on private.depot_retail_price_reminders from public,anon,authenticated,service_role;

create function private.owner_retail_price_reminder_ids(p_business_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $list$
begin
  if not exists (
    select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.user_id=auth.uid() and m.business_id=p_business_id and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
  ) then raise exception 'Retail price reminders unavailable' using errcode='42501'; end if;
  return (
    select coalesce(jsonb_agg(r.product_id order by r.product_id),'[]'::jsonb)
    from private.depot_retail_price_reminders r
    join public.products p on p.id=r.product_id and p.business_id=r.business_id
    where r.business_id=p_business_id and p.is_active and coalesce(p.bottle_price,0)=0
  );
end $list$;

create function private.set_owner_retail_price_reminder(p_business_id uuid,p_product_id uuid,p_enabled boolean)
returns boolean language plpgsql volatile security definer set search_path='' as $save$
begin
  if p_enabled is null or not exists (
    select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.user_id=auth.uid() and m.business_id=p_business_id and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
    for share of m,b
  ) then raise exception 'Retail price reminders unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('depot-retail-reminder:'||p_business_id::text,0));
  perform 1 from public.products p where p.id=p_product_id and p.business_id=p_business_id
    and (not p_enabled or (p.is_active and coalesce(p.bottle_price,0)=0))
   for share;
  if not found then raise exception 'Drink unavailable' using errcode='42501'; end if;
  if not p_enabled then
    delete from private.depot_retail_price_reminders where business_id=p_business_id and product_id=p_product_id;
    return true;
  end if;
  -- Clear completed and retired reminders before adding another one.
  delete from private.depot_retail_price_reminders r using public.products p
    where r.business_id=p_business_id and p.id=r.product_id and p.business_id=r.business_id
      and (not p.is_active or coalesce(p.bottle_price,0)>0);
  if exists(select 1 from private.depot_retail_price_reminders where business_id=p_business_id and product_id=p_product_id) then
    return true;
  end if;
  if (select count(*) from private.depot_retail_price_reminders where business_id=p_business_id)>=100 then
    return false;
  end if;
  insert into private.depot_retail_price_reminders(business_id,product_id) values(p_business_id,p_product_id);
  return true;
end $save$;

create function public.owner_retail_price_reminder_ids(p_business_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.owner_retail_price_reminder_ids(p_business_id);
$$;
create function public.set_owner_retail_price_reminder(p_business_id uuid,p_product_id uuid,p_enabled boolean)
returns boolean language sql volatile security invoker set search_path='' as $$
  select private.set_owner_retail_price_reminder(p_business_id,p_product_id,p_enabled);
$$;
revoke all on function private.owner_retail_price_reminder_ids(uuid),private.set_owner_retail_price_reminder(uuid,uuid,boolean),
  public.owner_retail_price_reminder_ids(uuid),public.set_owner_retail_price_reminder(uuid,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.owner_retail_price_reminder_ids(uuid),private.set_owner_retail_price_reminder(uuid,uuid,boolean),
  public.owner_retail_price_reminder_ids(uuid),public.set_owner_retail_price_reminder(uuid,uuid,boolean) to authenticated;
rollback;
