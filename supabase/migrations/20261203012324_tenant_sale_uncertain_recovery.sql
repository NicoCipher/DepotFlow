-- A missing receipt never proves that a sale failed. An explicit close can
-- prove it by permanently preventing a late write with the same request ID.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.business_sale_request_fences (
  business_id uuid not null references private.businesses(id) on delete restrict,
  request_id uuid not null,
  closed_at timestamptz not null default pg_catalog.now(),
  primary key (business_id, request_id)
);
alter table private.business_sale_request_fences enable row level security;
revoke all on private.business_sale_request_fences from public, anon, authenticated, service_role;

create function public.check_business_sale_request(
  p_business_id uuid, p_request_id uuid, p_close boolean default false
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_sale_id uuid;
begin
  if p_business_id is null or p_request_id is null or p_close is null or auth.uid() is null then
    raise exception using errcode='42501', message='Depot sale status is unavailable';
  end if;
  -- Use the same membership/status locks as the sale writer. Deliberately do
  -- not require the write gate: a committed receipt stays recoverable on pause.
  perform 1 from private.business_memberships m
  join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and m.user_id=auth.uid()
    and m.member_kind='owner' and m.status='active'
    and b.status='active' and b.legacy_singleton is null
  for share of m,b;
  if not found then
    raise exception using errcode='42501', message='Depot sale status is unavailable';
  end if;
  -- After waiting for the writer, the next query must see its committed row.
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode='0A000', message='Retry depot sale status in a read committed transaction';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0)
  );
  select s.id into v_sale_id from public.sales s
  where s.business_id=p_business_id and s.request_id=p_request_id;
  if found then
    return pg_catalog.jsonb_build_object('status','saved','saleId',v_sale_id);
  end if;
  if p_close then
    insert into private.business_sale_request_fences(business_id, request_id)
    values (p_business_id, p_request_id) on conflict do nothing;
  end if;
  if exists (
    select 1 from private.business_sale_request_fences f
    where f.business_id=p_business_id and f.request_id=p_request_id
  ) then
    return pg_catalog.jsonb_build_object('status','closed');
  end if;
  return pg_catalog.jsonb_build_object('status','unknown');
end;
$$;
revoke all on function public.check_business_sale_request(uuid,uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.check_business_sale_request(uuid,uuid,boolean) to authenticated;

create function private.reject_closed_business_sale_request()
returns trigger
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  -- Ignore the legacy shop and older unscoped sales. A fence can never apply
  -- to those rows. A new depot row requires the same lock as status/close.
  if not exists (
    select 1 from private.businesses b
    where b.id=new.business_id and b.legacy_singleton is null
  ) then
    return new;
  end if;
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode='0A000', message='Retry depot sale in a read committed transaction';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.business_id::text||':'||new.request_id::text,0)
  );
  if exists (
    select 1 from private.business_sale_request_fences f
    where f.business_id=new.business_id and f.request_id=new.request_id
  ) then
    raise exception using errcode='23514', message='This depot sale request was closed. It cannot be saved.';
  end if;
  return new;
end;
$$;
revoke all on function private.reject_closed_business_sale_request()
  from public, anon, authenticated, service_role;
create trigger reject_closed_business_sale_request
  before insert on public.sales for each row
  when (new.business_id is not null and new.request_id is not null)
  execute function private.reject_closed_business_sale_request();

commit;
