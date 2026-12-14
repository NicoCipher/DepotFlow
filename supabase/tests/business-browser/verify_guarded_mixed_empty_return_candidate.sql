-- PROOF ONLY. Disposable checkout launcher checks the synthetic loopback environment.
\if :{?depotflow_disposable_mixed_return_probe}
\else
  \quit 3
\endif
begin;

create table private.fixture_leftover_return_receipts (
  business_id uuid not null, request_id uuid not null,
  primary key (business_id,request_id),
  foreign key(business_id,request_id) references private.customer_empty_intake_receipts(business_id,request_id)
);
create table private.fixture_leftover_return_context (
  tx bigint not null, actor_id uuid not null, business_id uuid not null, request_id uuid not null,
  bucket text not null, item text not null, quantity integer not null check(quantity>0),
  primary key(tx,business_id,bucket,item),
  foreign key(business_id,request_id) references private.fixture_leftover_return_receipts(business_id,request_id)
);
alter table private.fixture_leftover_return_context enable row level security;
alter table private.fixture_leftover_return_receipts enable row level security;
revoke all on private.fixture_leftover_return_context, private.fixture_leftover_return_receipts
  from public, anon, authenticated, service_role;

-- Extend only the exact two physical-state paths, with an exact positive delta
-- and immutable receipt source. All current authorization branches remain.
do $splice$
declare
  s text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor constant text:='  select g.business_id into v_business';
  patch constant text:=$guard$
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE') then
    if tg_table_name='empty_crate_stock' then
     if exists (
      select 1 from private.fixture_leftover_return_context x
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
      select 1 from private.fixture_leftover_return_context x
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

create function private.fixture_stock_only_mixed_return(d uuid,c uuid,req uuid,dt date,
  complete jsonb,bare jsonb,loose jsonb) returns jsonb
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
    if old.actor_id<>a or not exists (select 1 from private.fixture_leftover_return_receipts z
         where z.business_id=d and z.request_id=req)
    then raise exception 'Historical receipt cannot be posted through this path' using errcode='22023'; end if;
    -- Existing writer verifies exact physical input, customer, date and request.
    return private.record_customer_empty_intake(d,c,req,dt,complete,bare,loose,'[]');
  end if;
  saved:=private.record_customer_empty_intake(d,c,req,dt,complete,bare,loose,'[]');
  insert into private.fixture_leftover_return_receipts values(d,req);
  insert into private.fixture_leftover_return_context
    select txid_current(),a,d,req,'bare',x->>'crateId',(x->>'quantity')::int
      from jsonb_array_elements(saved->'bare') x
    union all select txid_current(),a,d,req,'loose',x->>'bottleType',(x->>'quantity')::int
      from jsonb_array_elements(saved->'loose') x;
  insert into public.empty_crate_stock(business_id,crate_type,crate_type_id,quantity)
    select d,t.name,t.id,x.quantity
      from private.fixture_leftover_return_context x join public.crate_types t on t.business_id=d and t.id::text=x.item
      where x.tx=txid_current() and x.business_id=d and x.request_id=req and x.bucket='bare' order by t.id
    on conflict(crate_type_id) do update set quantity=public.empty_crate_stock.quantity+excluded.quantity
      where public.empty_crate_stock.business_id=d;
  get diagnostics n=row_count;
  if n<>jsonb_array_length(saved->'bare') then raise exception 'Bare crates were not all posted'; end if;
  insert into public.empty_bottle_stock(business_id,bottle_type,quantity)
    select d,x.item,x.quantity from private.fixture_leftover_return_context x
      where x.tx=txid_current() and x.business_id=d and x.request_id=req and x.bucket='loose' order by x.item
    on conflict(business_id,bottle_type) do update set quantity=public.empty_bottle_stock.quantity+excluded.quantity;
  get diagnostics n=row_count;
  if n<>jsonb_array_length(saved->'loose') then raise exception 'Loose bottles were not all posted'; end if;
  delete from private.fixture_leftover_return_context x where x.tx=txid_current() and x.business_id=d and x.request_id=req;
  return saved;
end
$writer$;
revoke all on function private.fixture_stock_only_mixed_return(uuid,uuid,uuid,date,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;

do $proof$
declare
  d constant uuid:='a7300000-0000-4000-9000-000000000001';
  c constant uuid:='a7300000-0000-4000-9000-000000000051';
  crate constant uuid:='e2258000-0000-4000-9000-000000000112';
  req uuid:=gen_random_uuid(); fail_req uuid:=gen_random_uuid(); historical uuid:=gen_random_uuid();
  who uuid; kind text; today date:=(now() at time zone 'Africa/Lagos')::date;
  sets constant jsonb:='[{"brewery":"NB","quantity":3}]';
  bare jsonb:=jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1));
  loose jsonb; saved jsonb; setbase bigint; cratebase integer; bottlebase integer; touched bigint;
begin
  select user_id into strict who from private.business_memberships where business_id=d and member_kind='owner' and status='active';
  select bottle_type into strict kind from public.products
    where business_id=d and bottles_returnable and bottle_type is not null order by bottle_type limit 1;
  loose:=jsonb_build_array(jsonb_build_object('bottleType',kind,'quantity',4));
  perform set_config('request.jwt.claim.sub',who::text,true);
  perform private.record_customer_empty_intake(d,c,historical,today,sets,bare,loose,'[]');
  begin
    perform private.fixture_stock_only_mixed_return(d,c,historical,today,sets,bare,loose);
    raise exception 'Historical receipt was allowed';
  exception when invalid_parameter_value then null; end;
  select coalesce(sum(quantity),0) into setbase from private.brewery_surplus_empty_stock where business_id=d and brewery='NB';
  select coalesce((select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate),0) into cratebase;
  select coalesce((select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind),0) into bottlebase;
  saved:=private.fixture_stock_only_mixed_return(d,c,req,today,sets,bare,loose);
  if saved is distinct from private.fixture_stock_only_mixed_return(d,c,req,today,sets,bare,loose)
    or saved->'bottleCredits' is distinct from '[]'::jsonb then raise exception 'Different replay or unexpected debt credit'; end if;
  if (select sum(quantity) from private.brewery_surplus_empty_stock where business_id=d and brewery='NB')<>setbase+3
    or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from cratebase+1
    or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind) is distinct from bottlebase+4
    then raise exception 'Mixed posting did not apply the three exact amounts once'; end if;
  if exists(select 1 from private.fixture_leftover_return_context) then raise exception 'Stock permission context was not cleared'; end if;
  if has_function_privilege('authenticated','private.fixture_stock_only_mixed_return(uuid,uuid,uuid,date,jsonb,jsonb,jsonb)','EXECUTE') then
    raise exception 'Proof-only writer is executable by the web role';
  end if;
  -- Test the real web role, not the privileged database owner running psql.
  execute 'set local role authenticated';
  begin
    update public.empty_bottle_stock set quantity=quantity+4 where business_id=d and bottle_type=kind;
    get diagnostics touched=row_count;
    if touched<>0 then raise exception 'Authenticated direct count write escaped the active protections'; end if;
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  -- Fail the last write after receipt, sets, and crate. Verify atomic rollback.
  execute format('alter table public.empty_bottle_stock add constraint fixture_late_failure check (business_id is distinct from %L::uuid or bottle_type<>%L or quantity<=%s)',
    d,kind,bottlebase+4);
  begin
    perform private.fixture_stock_only_mixed_return(d,c,fail_req,today,sets,bare,loose);
    raise exception 'Expected a late bottle stock rejection';
  exception when check_violation then null; end;
  if exists(select 1 from private.customer_empty_intake_receipts where business_id=d and request_id=fail_req)
     or exists(select 1 from private.fixture_leftover_return_receipts where business_id=d and request_id=fail_req)
     or (select sum(quantity) from private.brewery_surplus_empty_stock where business_id=d and brewery='NB')<>setbase+3
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from cratebase+1
     or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind) is distinct from bottlebase+4
  then raise exception 'Late rejection partially committed a return'; end if;
  raise notice 'PASS guarded candidate: real composed guard posts 3 full + 1 bare + 4 loose once, refuses historical replay and direct writes, and rolls back all effects on a late failure';
end
$proof$;
rollback;
