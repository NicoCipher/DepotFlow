-- Add a customer to a paid walk-in as a separate, internal association.
-- No sales, receipt snapshots, payments, or stock rows are rewritten.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.customers alter column phone drop not null;
alter table private.business_customer_registration_requests alter column customer_phone drop not null;

-- Keep the existing authorization, normalization, and retry handling.
do $optional_phone$
declare
  definition text:=pg_catalog.pg_get_functiondef(
    'public.register_business_customer(uuid,uuid,text,text,text,text)'::regprocedure);
  anchor text;
  replacement text;
begin
  for anchor,replacement in values
    (' or p_phone is null',''),
    ('v_phone:=pg_catalog.btrim(p_phone);','v_phone:=nullif(pg_catalog.btrim(p_phone),'''');')
  loop
    if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
      raise exception 'Customer registration definition drift';
    end if;
    definition:=replace(definition,anchor,replacement);
  end loop;
  execute definition;
end;
$optional_phone$;

create table public.walk_in_sale_customers (
  business_id uuid not null,
  sale_id uuid not null,
  customer_id uuid not null,
  linked_by uuid not null references auth.users(id) on delete restrict,
  linked_at timestamptz not null default pg_catalog.now(),
  primary key (business_id,sale_id),
  foreign key (business_id,sale_id) references public.sales(business_id,id) on delete restrict,
  foreign key (business_id,customer_id) references public.customers(business_id,id) on delete restrict
);
create index walk_in_sale_customers_customer on public.walk_in_sale_customers(business_id,customer_id,linked_at desc,sale_id);
alter table public.walk_in_sale_customers enable row level security;
revoke all on public.walk_in_sale_customers from public,anon,authenticated,service_role;
grant select (business_id,sale_id,customer_id,linked_at) on public.walk_in_sale_customers to authenticated;
create policy owner_reads_customer_link on public.walk_in_sale_customers for select to authenticated
  using (private.can_manage_new_customer(business_id));

create function private.attach_walk_in_sale_customer(
  p_business_id uuid, p_sale_id uuid, p_customer_id uuid,
  p_request_id uuid, p_name text, p_phone text
) returns uuid
language plpgsql volatile security definer set search_path=''
as $attach$
declare
  v_actor uuid:=auth.uid();
  v_customer uuid:=p_customer_id;
  v_link uuid;
  v_matches integer;
begin
  if v_actor is null then
    raise exception 'A depot owner is required' using errcode='42501';
  end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=v_actor and m.member_kind='owner'
    and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found or not private.can_manage_new_customer(p_business_id) then
    raise exception 'This depot is unavailable' using errcode='42501';
  end if;
  if p_request_id is null or (v_customer is null and p_name is null)
    or (v_customer is not null and (p_name is not null or p_phone is not null)) then
    raise exception 'Choose or add one customer' using errcode='22023';
  end if;
  -- Serialize on the exact original sale. A concurrent attempt cannot
  -- overwrite the link or create a second customer for that sale.
  perform 1 from public.sales s where s.business_id=p_business_id and s.id=p_sale_id
    and s.customer_id is null and s.receipt_customer_name='Walk-in customer'
    and s.receipt_status='valid' and s.receipt_number is not null
    and s.total_amount>0 and s.paid_amount=s.total_amount
    and s.payment_method in ('cash','transfer','pos') for update;
  if not found then
    raise exception 'Only a paid walk-in sale can be linked' using errcode='22023';
  end if;
  select l.customer_id into v_link from public.walk_in_sale_customers l
    where l.business_id=p_business_id and l.sale_id=p_sale_id;
  if v_link is not null then
    if v_link=v_customer or (v_customer is null and exists(
      select 1 from private.business_customer_registration_requests r
        where r.business_id=p_business_id and r.request_id=p_request_id
        and r.owner_id=v_actor and r.customer_id=v_link
        and r.customer_name=pg_catalog.btrim(pg_catalog.regexp_replace(p_name,'[[:space:]]+',' ','g'))
        and r.customer_phone is not distinct from nullif(pg_catalog.btrim(p_phone),'')
    )) then return v_link; end if;
    raise exception 'This sale already has a customer' using errcode='23505';
  end if;
  if v_customer is null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('register-business-customer:'||p_business_id::text,0));
    -- Disallow using a previously issued directory or other sale request to
    -- create a customer here; an existing profile must be picked explicitly.
    if exists(select 1 from private.business_customer_registration_requests r
      where r.business_id=p_business_id and r.request_id=p_request_id) then
      raise exception 'Use the existing customer profile' using errcode='23505';
    end if;
    v_customer:=(public.register_business_customer(p_business_id,p_request_id,p_name,p_phone,null,null)->>'customerId')::uuid;
    select count(*) into v_matches from public.customers c join public.customers added
      on added.id=v_customer and added.business_id=c.business_id
      where c.business_id=p_business_id and c.archived_at is null
      and (pg_catalog.lower(c.name)=pg_catalog.lower(added.name)
        and (added.phone is null or c.phone is null) or c.phone=added.phone);
    if v_matches<>1 then
      raise exception 'A matching customer already exists' using errcode='23505';
    end if;
  end if;
  perform 1 from public.customers c where c.business_id=p_business_id and c.id=v_customer
    and c.archived_at is null for share;
  if not found then
    raise exception 'Customer not available in this depot' using errcode='22023';
  end if;
  insert into public.walk_in_sale_customers(business_id,sale_id,customer_id,linked_by)
    values(p_business_id,p_sale_id,v_customer,v_actor);
  return v_customer;
end;
$attach$;
revoke all on function private.attach_walk_in_sale_customer(uuid,uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.attach_walk_in_sale_customer(uuid,uuid,uuid,uuid,text,text) to authenticated;

create function public.attach_walk_in_sale_customer(
  p_business_id uuid, p_sale_id uuid, p_customer_id uuid,
  p_request_id uuid, p_name text, p_phone text
) returns uuid
language sql volatile security invoker set search_path=''
as $api$
  select private.attach_walk_in_sale_customer($1,$2,$3,$4,$5,$6);
$api$;
revoke all on function public.attach_walk_in_sale_customer(uuid,uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.attach_walk_in_sale_customer(uuid,uuid,uuid,uuid,text,text) to authenticated;
commit;
