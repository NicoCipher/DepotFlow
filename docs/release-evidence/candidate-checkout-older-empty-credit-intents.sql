-- #130 candidate: if future checkout applies older credits, it must also
-- commit the exact matching sale and immutable receipt lines, or roll back.
begin;
create table private.checkout_older_empty_credit_intents (
  business_id uuid not null,
  request_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null,
  -- Output of private.lock_checkout_older_empty_credits, in canonical order.
  credits jsonb not null check (
    jsonb_typeof(credits)='array' and
    case when jsonb_typeof(credits)='array' then jsonb_array_length(credits) between 1 and 100 else false end
    and octet_length(credits::text)<=32768),
  writer_tx bigint not null default txid_current(),
  primary key(business_id,request_id),
  foreign key(business_id,customer_id) references public.customers(business_id,id)
);
alter table private.checkout_older_empty_credit_intents enable row level security;
revoke all on private.checkout_older_empty_credit_intents from public,anon,authenticated,service_role;

create function private.require_checkout_older_empty_credit_receipt()
returns trigger language plpgsql security definer set search_path=''
as $guard$
declare
  v_sale uuid;
  v_saved jsonb;
  v_count bigint;
begin
  select s.id into v_sale from public.sales s
  where s.business_id=new.business_id and s.request_id=new.request_id
    and s.customer_id=new.customer_id and s.receipt_status='valid';
  if v_sale is null then
    raise exception 'Empty credits require the same saved checkout' using errcode='23514';
  end if;
  select jsonb_agg(jsonb_build_object('kind',r.kind,'type',r.physical_type,
    'before',r.previous_owed,'credited',r.quantity,'remainingBeforeTodaySale',r.remaining_before_sale)
    order by r.kind,r.physical_type),count(*)
  into v_saved,v_count
  from private.checkout_extra_empty_receipt_lines r
  where r.business_id=new.business_id and r.sale_id=v_sale and r.disposition='older_debt'
    and r.actor_id=new.actor_id;
  if v_saved is distinct from new.credits or v_count<>(
    select count(*) from private.checkout_extra_empty_receipt_lines r
    where r.business_id=new.business_id and r.sale_id=v_sale and r.disposition='older_debt'
  ) then
    raise exception 'Empty credits do not match the saved checkout receipt' using errcode='23514';
  end if;
  return null;
end;
$guard$;
revoke all on function private.require_checkout_older_empty_credit_receipt() from public,anon,authenticated,service_role;

create constraint trigger require_checkout_older_empty_credit_receipt
after insert on private.checkout_older_empty_credit_intents deferrable initially deferred
for each row execute function private.require_checkout_older_empty_credit_receipt();
create trigger reject_checkout_older_empty_intent_edit
before update or delete on private.checkout_older_empty_credit_intents
for each row execute function private.reject_checkout_extra_empty_receipt_edit();

-- The atomic writer must insert the intent before updating obligations,
-- using normalized locked inputs. There is intentionally no public path
-- to insert an intent, nor any stock/debt update in this package.
commit;
