-- #130 candidate only: bind canonical extra-return input to a sale request.
-- No public endpoint and no inventory/customer write.
begin;
create table private.checkout_extra_empty_request_inputs (
  business_id uuid not null,
  request_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null,
  writer_tx bigint not null default txid_current(),
  terms jsonb not null check (jsonb_typeof(terms)='object' and octet_length(terms::text)<=32768),
  primary key(business_id,request_id),
  foreign key(business_id,customer_id) references public.customers(business_id,id)
);
alter table private.checkout_extra_empty_request_inputs enable row level security;
revoke all on private.checkout_extra_empty_request_inputs from public,anon,authenticated,service_role;
create trigger reject_checkout_extra_empty_input_edit
before update or delete on private.checkout_extra_empty_request_inputs for each row
execute function private.reject_checkout_extra_empty_receipt_edit();

create function private.require_checkout_extra_empty_input_sale()
returns trigger language plpgsql security definer set search_path=''
as $require$
begin
  if not exists(select 1 from public.sales s where s.business_id=new.business_id
      and s.request_id=new.request_id and s.customer_id=new.customer_id and s.receipt_status='valid')
  then raise exception 'Extra returns require the same saved checkout' using errcode='23514'; end if;
  return null;
end;
$require$;
revoke all on function private.require_checkout_extra_empty_input_sale()
from public,anon,authenticated,service_role;
create constraint trigger require_checkout_extra_empty_input_sale
after insert on private.checkout_extra_empty_request_inputs deferrable initially deferred
for each row execute function private.require_checkout_extra_empty_input_sale();

create function private.reserve_checkout_extra_empty_input(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_terms jsonb
) returns text
language plpgsql volatile security definer set search_path=''
as $reserve$
declare
  v_actor uuid := auth.uid();
  v_prior private.checkout_extra_empty_request_inputs%rowtype;
begin
  if v_actor is null or p_request_id is null or not exists(
    select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    join public.customers c on c.business_id=b.id and c.id=p_customer_id and c.archived_at is null
    where m.business_id=p_business_id and m.user_id=v_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null
  ) then raise exception 'Extra returns are unavailable for this sale' using errcode='42501'; end if;
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed'
  then raise exception 'Review the sale in a read committed transaction' using errcode='0A000'; end if;
  if jsonb_typeof(p_terms) is distinct from 'object'
    or octet_length(p_terms::text)>32768
    or jsonb_typeof(p_terms->'held') is distinct from 'array'
    or jsonb_typeof(p_terms->'credits') is distinct from 'array'
    or jsonb_typeof(p_terms->'currentReturns') is distinct from 'object'
    or jsonb_typeof(p_terms#>'{currentReturns,crates}') is distinct from 'array'
    or jsonb_typeof(p_terms#>'{currentReturns,bottles}') is distinct from 'array'
    or (p_terms-array['currentReturns','held','credits']) <> '{}'::jsonb
  then raise exception 'Check the reviewed extra-return details' using errcode='22023'; end if;
  if jsonb_array_length(p_terms->'held')+jsonb_array_length(p_terms->'credits') not between 1 and 100
  then raise exception 'Check the number of extra-return decisions' using errcode='22023'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
  select * into v_prior from private.checkout_extra_empty_request_inputs
    where business_id=p_business_id and request_id=p_request_id;
  if found then
    if v_prior.customer_id<>p_customer_id or v_prior.actor_id<>v_actor or v_prior.terms<>p_terms
    then raise exception 'This sale request already has different extra-return details' using errcode='22023'; end if;
    if exists(select 1 from public.sales s where s.business_id=p_business_id
      and s.request_id=p_request_id and s.customer_id=p_customer_id and s.receipt_status='valid')
    then return 'recorded'; end if;
    raise exception 'The matching sale is still pending' using errcode='40001';
  end if;
  if exists(select 1 from public.sales s where s.business_id=p_business_id and s.request_id=p_request_id)
  then raise exception 'A saved sale cannot gain new extra-return details' using errcode='22023'; end if;
  insert into private.checkout_extra_empty_request_inputs(business_id,request_id,customer_id,actor_id,terms)
  values(p_business_id,p_request_id,p_customer_id,v_actor,p_terms);
  return 'reserved';
end;
$reserve$;
revoke all on function private.reserve_checkout_extra_empty_input(uuid,uuid,uuid,jsonb)
from public,anon,authenticated,service_role;
commit;
