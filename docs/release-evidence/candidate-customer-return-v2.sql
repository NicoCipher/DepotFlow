-- STAGED CANDIDATE ONLY. Not an automatically applied migration.
-- Installs with zero enrolled depots. Never enable from this file.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create table private.customer_return_v2_gate (
  business_id uuid primary key references private.businesses(id) on delete restrict,
  enabled boolean not null default false
);
alter table private.customer_return_v2_gate enable row level security;
revoke all on private.customer_return_v2_gate from public,anon,authenticated,service_role;

create table private.customer_return_v2_stock_receipts (
  business_id uuid not null, request_id uuid not null,
  primary key (business_id,request_id),
  foreign key(business_id,request_id) references private.customer_empty_intake_receipts(business_id,request_id)
);
create table private.customer_return_v2_stock_context (
  tx bigint not null, actor_id uuid not null, business_id uuid not null, request_id uuid not null,
  bucket text not null, item text not null, quantity integer not null check(quantity>0),
  primary key(tx,business_id,bucket,item),
  foreign key(business_id,request_id) references private.customer_return_v2_stock_receipts(business_id,request_id)
);
alter table private.customer_return_v2_stock_context enable row level security;
alter table private.customer_return_v2_stock_receipts enable row level security;
revoke all on private.customer_return_v2_stock_context, private.customer_return_v2_stock_receipts
  from public, anon, authenticated, service_role;

create table private.customer_return_v2_crate_credit (
  business_id uuid not null, request_id uuid not null, customer_id uuid not null,
  actor_id uuid not null, crate_id uuid not null, expected integer not null, quantity integer not null,
  primary key (business_id,request_id),
  check(quantity>0 and expected>=quantity),
  foreign key(business_id,request_id) references private.customer_return_v2_stock_receipts(business_id,request_id)
);
create table private.customer_return_v2_crate_context (
  tx bigint not null, business_id uuid not null, request_id uuid not null,
  primary key(tx,business_id,request_id),
  foreign key(business_id,request_id) references private.customer_return_v2_crate_credit(business_id,request_id)
);
alter table private.customer_return_v2_crate_credit enable row level security;
alter table private.customer_return_v2_crate_context enable row level security;
revoke all on private.customer_return_v2_crate_credit,private.customer_return_v2_crate_context from public,anon,authenticated,service_role;

-- Extend only the exact two physical-state paths, with an exact positive delta
-- and immutable receipt source. All current authorization branches remain.
do $splice$
declare
  s text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor constant text:='  select g.business_id into v_business';
  patch constant text:=$guard$
  if tg_table_schema='public' and tg_table_name='crate_obligations' and tg_op='UPDATE' then
    if new.business_id is not distinct from old.business_id
       and new.customer_id is not distinct from old.customer_id
       and new.crate_type_id is not distinct from old.crate_type_id
       and new.crate_type is not distinct from old.crate_type
       and exists (
          select 1 from private.customer_return_v2_crate_context x
          join private.customer_return_v2_crate_credit k using (business_id,request_id)
          where x.tx=txid_current() and k.actor_id=auth.uid() and k.business_id=new.business_id
            and k.customer_id=new.customer_id and k.crate_id=new.crate_type_id and k.expected=old.quantity
            and new.quantity=old.quantity-k.quantity
       ) then return new; end if;
  end if;
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE') then
    if tg_table_name='empty_crate_stock' then
     if exists (
      select 1 from private.customer_return_v2_stock_context x
      where x.tx=txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
        and x.bucket='bare' and x.item=new.crate_type_id::text
        and case when tg_op='INSERT' then new.quantity=x.quantity
           else old.business_id is not distinct from new.business_id
            and old.crate_type_id is not distinct from new.crate_type_id
            and old.crate_type is not distinct from new.crate_type
            and new.quantity-old.quantity=x.quantity end
    ) then return new; end if;
    elsif tg_table_name='empty_bottle_stock' then
     if exists (
      select 1 from private.customer_return_v2_stock_context x
      where x.tx=txid_current() and x.actor_id=auth.uid() and x.business_id=new.business_id
        and x.bucket='loose' and x.item=new.bottle_type
        and case when tg_op='INSERT' then new.quantity=x.quantity
           else old.business_id is not distinct from new.business_id
            and old.bottle_type is not distinct from new.bottle_type
            and old.stock_id is not distinct from new.stock_id
            and new.quantity-old.quantity=x.quantity end
    ) then return new; end if;
    end if;
  end if;
$guard$;
begin
  if (length(s)-length(replace(s,anchor,'')))/length(anchor)<>1 then
    raise exception 'Legacy guard changed: review exact splice before testing';
  end if;
  execute replace(s,anchor,patch||anchor);
end;
$splice$;

create function private.record_customer_return_v2_physical(d uuid,c uuid,req uuid,dt date,
  complete jsonb,bare jsonb,loose jsonb,credits jsonb) returns jsonb
language plpgsql security definer set search_path='' as $writer$
declare
  a uuid:=auth.uid();
  old private.customer_empty_intake_receipts%rowtype;
  saved jsonb;
  n bigint;
begin
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
   where m.business_id=d and m.user_id=a and m.member_kind='owner' and m.status='active'
     and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'Depot unavailable' using errcode='42501'; end if;
  perform 1 from public.customers k where k.business_id=d and k.id=c and k.archived_at is null for update;
  if not found then raise exception 'Customer unavailable' using errcode='42501'; end if;
  select * into old from private.customer_empty_intake_receipts where business_id=d and request_id=req;
  if found then
    if old.actor_id<>a or not exists (select 1 from private.customer_return_v2_stock_receipts z
         where z.business_id=d and z.request_id=req)
    then raise exception 'Historical receipt cannot be posted through this path' using errcode='22023'; end if;
    -- Existing writer verifies exact physical input, customer, date and request.
    return private.record_customer_empty_intake(d,c,req,dt,complete,bare,loose,credits);
  end if;
  saved:=private.record_customer_empty_intake(d,c,req,dt,complete,bare,loose,credits);
  insert into private.customer_return_v2_stock_receipts values(d,req);
  insert into private.customer_return_v2_stock_context
    select txid_current(),a,d,req,'bare',x->>'crateId',(x->>'quantity')::int
      from jsonb_array_elements(saved->'bare') x
    union all select txid_current(),a,d,req,'loose',x->>'bottleType',(x->>'quantity')::int
      from jsonb_array_elements(saved->'loose') x;
  insert into public.empty_crate_stock(business_id,crate_type,crate_type_id,quantity)
    select d,t.name,t.id,x.quantity
      from private.customer_return_v2_stock_context x join public.crate_types t on t.business_id=d and t.id::text=x.item
      where x.tx=txid_current() and x.business_id=d and x.request_id=req and x.bucket='bare' order by t.id
    on conflict(crate_type_id) do update set quantity=public.empty_crate_stock.quantity+excluded.quantity
      where public.empty_crate_stock.business_id=d;
  get diagnostics n=row_count;
  if n<>jsonb_array_length(saved->'bare') then raise exception 'Bare crates were not all posted'; end if;
  insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
    select d,x.item,x.quantity from private.customer_return_v2_stock_context x
      where x.tx=txid_current() and x.business_id=d and x.request_id=req and x.bucket='loose' order by x.item
    on conflict(business_id,bottle_type) do update set quantity=public.empty_bottle_stock.quantity+excluded.quantity;
  get diagnostics n=row_count;
  if n<>jsonb_array_length(saved->'loose') then raise exception 'Loose bottles were not all posted'; end if;
  delete from private.customer_return_v2_stock_context x where x.tx=txid_current() and x.business_id=d and x.request_id=req;
  return saved;
end
$writer$;
revoke all on function private.record_customer_return_v2_physical(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;

-- Exact named bare crate debt only, never inferred from brewery counts.
create function private.record_customer_return_v2_with_crate(
  d uuid,c uuid,req uuid,dt date,complete jsonb,bare jsonb,loose jsonb,credits jsonb,
  crate uuid,expected integer,apply_count integer
) returns jsonb language plpgsql security definer set search_path='' as $credit$
declare
  a uuid:=auth.uid();
  old private.customer_return_v2_crate_credit%rowtype;
  current_qty integer;
  saved jsonb;
  physical integer;
  touched bigint;
begin
  if expected is null or apply_count is null or apply_count<1 or apply_count>expected or crate is null then
    raise exception 'Invalid crate balance credit' using errcode='22023'; end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
   where m.business_id=d and m.user_id=a and m.member_kind='owner' and m.status='active'
     and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'Depot unavailable' using errcode='42501'; end if;
  perform 1 from public.customers k where k.business_id=d and k.id=c and k.archived_at is null for update;
  if not found then raise exception 'Customer unavailable' using errcode='42501'; end if;
  select * into old from private.customer_return_v2_crate_credit k where k.business_id=d and k.request_id=req;
  if found then
    if old.actor_id<>a or old.customer_id<>c or old.crate_id<>crate or old.expected<>expected or old.quantity<>apply_count then
      raise exception 'This credit request was already used' using errcode='22023'; end if;
    saved:=private.record_customer_return_v2_physical(d,c,req,dt,complete,bare,loose,credits);
    return saved||jsonb_build_object('crateCredit',old.quantity,'crateRemaining',old.expected-old.quantity);
  end if;
  if exists(select 1 from private.customer_empty_intake_receipts k where k.business_id=d and k.request_id=req) then
    raise exception 'Do not reallocate an already saved return here' using errcode='22023'; end if;
  select quantity into current_qty from public.crate_obligations k
    where k.business_id=d and k.customer_id=c and k.crate_type_id=crate for update;
  if current_qty is distinct from expected then raise exception 'The crate balance changed' using errcode='40001'; end if;
  saved:=private.record_customer_return_v2_physical(d,c,req,dt,complete,bare,loose,credits);
  select coalesce(sum((x->>'quantity')::int),0) into physical
    from jsonb_array_elements(saved->'bare') x where x->>'crateId'=crate::text;
  if physical<apply_count then raise exception 'Only matching crates from this return may be applied' using errcode='22023'; end if;
  insert into private.customer_return_v2_crate_credit values(d,req,c,a,crate,expected,apply_count);
  insert into private.customer_return_v2_crate_context values(txid_current(),d,req);
  update public.crate_obligations k set quantity=expected-apply_count
    where k.business_id=d and k.customer_id=c and k.crate_type_id=crate and k.quantity=expected;
  get diagnostics touched=row_count;
  if touched<>1 then raise exception 'The crate balance changed' using errcode='40001'; end if;
  delete from private.customer_return_v2_crate_context x where x.tx=txid_current() and x.business_id=d and x.request_id=req;
  return saved||jsonb_build_object('crateCredit',apply_count,'crateRemaining',expected-apply_count);
end;
$credit$;
revoke all on function private.record_customer_return_v2_with_crate(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,uuid,integer,integer)
  from public,anon,authenticated,service_role;

-- Only these two entry points are available to a web owner. Private functions
-- and contexts cannot be called or written by authenticated clients.
create function public.can_record_customer_return_v2(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $gate$
  select exists(select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join private.customer_return_v2_gate g on g.business_id=b.id and g.enabled
    where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null);
$gate$;

create function public.record_customer_return_v2(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_business_date date,
  p_complete jsonb, p_bare jsonb, p_loose jsonb, p_bottle_credits jsonb, p_crate_credit jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $api$
declare result jsonb;
begin
  perform 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join private.customer_return_v2_gate g on g.business_id=b.id and g.enabled
    where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b,g;
  if not found then raise exception 'New returns are not available in this depot' using errcode='42501'; end if;
  if p_crate_credit is null then
    result:=private.record_customer_return_v2_physical(p_business_id,p_customer_id,p_request_id,p_business_date,
      p_complete,p_bare,p_loose,p_bottle_credits);
    if exists(select 1 from private.customer_return_v2_crate_credit k
      where k.business_id=p_business_id and k.request_id=p_request_id) then
      raise exception 'This request was already used with a crate credit' using errcode='22023';
    end if;
  else
    if jsonb_typeof(p_crate_credit) is distinct from 'object'
       or (p_crate_credit - array['crateId','expectedOwed','quantity'])<>'{}'::jsonb
       or coalesce(p_crate_credit->>'crateId','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
       or jsonb_typeof(p_crate_credit->'expectedOwed') is distinct from 'number'
       or jsonb_typeof(p_crate_credit->'quantity') is distinct from 'number'
       or coalesce(p_crate_credit->>'expectedOwed','') !~ '^[1-9][0-9]{0,8}$'
       or coalesce(p_crate_credit->>'quantity','') !~ '^[1-9][0-9]{0,3}$'
    then raise exception 'Invalid crate credit' using errcode='22023'; end if;
    result:=private.record_customer_return_v2_with_crate(p_business_id,p_customer_id,p_request_id,p_business_date,
      p_complete,p_bare,p_loose,p_bottle_credits,(p_crate_credit->>'crateId')::uuid,
      (p_crate_credit->>'expectedOwed')::int,(p_crate_credit->>'quantity')::int);
  end if;
  return result||jsonb_build_object('stockPostingVersion',2);
end
$api$;

revoke all on function public.can_record_customer_return_v2(uuid),
  public.record_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb)
from public,anon,authenticated,service_role;
grant execute on function public.can_record_customer_return_v2(uuid),
  public.record_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb)
to authenticated;
commit;
