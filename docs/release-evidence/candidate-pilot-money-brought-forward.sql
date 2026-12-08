-- Opt-in release candidate. Does not post any customer balance or change any gate.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.pilot_brought_forward_context (
 tx bigint primary key, business_id uuid not null, customer_id uuid not null,
 actor_id uuid not null, request_id uuid not null, amount integer not null
);
alter table private.pilot_brought_forward_context enable row level security;
revoke all on private.pilot_brought_forward_context from public,anon,authenticated,service_role;

do $guard$
declare
 src text:=pg_catalog.pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 anchor text:='  select g.business_id into v_business';
 branch text:=$new$
  if tg_table_schema='public' and tg_op='INSERT'
     and tg_table_name in ('money_owed','customer_opening_balances') then
    if exists(select 1 from private.pilot_brought_forward_context x
       where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid()
       and x.business_id=new.business_id and x.customer_id=new.customer_id and x.amount=new.amount) then
      if tg_table_name='customer_opening_balances' then
        if not exists(select 1 from private.pilot_brought_forward_context x
           where x.tx=pg_catalog.txid_current() and x.request_id=new.request_id)
           or new.deposit_amount<>0 or new.crates<>'[]'::jsonb or new.bottles<>'[]'::jsonb then
          raise exception 'Invalid brought-forward balance context' using errcode='42501';
        end if;
      end if;
      return new;
    end if;
  end if;
$new$;
begin
 if (length(src)-length(replace(src,anchor,'')))/length(anchor)<>1
    or position('private.business_customer_opening_gate' in src)=0 then
   raise exception 'Unexpected business ledger guard definition';
 end if;
 execute replace(src,anchor,branch||anchor);
end;
$guard$;

create function private.can_view_pilot_brought_forward(p_business_id uuid) returns boolean
language sql stable security definer set search_path='' as $available$
 select auth.uid() is not null and private.full_checkout_pilot_allowed(p_business_id)
  and private.can_manage_new_customer(p_business_id)
  and exists(select 1 from private.business_customer_opening_gate where singleton and enabled)
  and exists(select 1 from private.businesses where id=p_business_id and status='active' and legacy_singleton is null);
$available$;
revoke all on function private.can_view_pilot_brought_forward(uuid) from public,anon,authenticated,service_role;
grant execute on function private.can_view_pilot_brought_forward(uuid) to authenticated;

create function public.can_view_pilot_brought_forward(p_business_id uuid) returns boolean
language sql stable security invoker set search_path='' as $read$
 select private.can_view_pilot_brought_forward($1);
$read$;
revoke all on function public.can_view_pilot_brought_forward(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_view_pilot_brought_forward(uuid) to authenticated;

create function private.record_pilot_brought_forward(
 p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_amount integer, p_business_date date, p_note text
) returns uuid language plpgsql volatile security definer set search_path=''
as $record$
declare
 actor uuid:=auth.uid();
 existing public.customer_opening_balances%rowtype;
 entry_id uuid;
 payload jsonb;
 note_text text:=pg_catalog.btrim(coalesce(p_note,''));
begin
 if actor is null then raise exception 'Depot owner required' using errcode='42501'; end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner'
   and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
 if not found or not private.can_view_pilot_brought_forward(p_business_id) then
   raise exception 'Brought-forward entry is not available in this depot' using errcode='42501';
 end if;
 if p_request_id is null or p_customer_id is null or p_amount is null or p_amount<=0
    or p_business_date is null or p_business_date not between date '2000-01-01' and (now() at time zone 'Africa/Lagos')::date
    or length(note_text) not between 1 and 300 or note_text ~ '[[:cntrl:]]' then
   raise exception 'Check the old balance, date and source note' using errcode='22023';
 end if;
 if not private.lock_full_checkout_pilot(p_business_id) then
   raise exception 'Brought-forward entry is paused' using errcode='42501';
 end if;
 perform 1 from private.business_customer_opening_gate where singleton and enabled for share;
 if not found then raise exception 'Brought-forward entry is paused' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
 -- Uses the same customer row lock as the sale and payment paths.
 perform 1 from public.customers c where c.id=p_customer_id and c.business_id=p_business_id and c.archived_at is null for update;
 if not found then raise exception 'Customer not available' using errcode='22023'; end if;
 payload:=jsonb_build_object('kind','pilot_money_brought_forward','customer',p_customer_id,'moneyOwed',p_amount,
   'date',p_business_date,'note',note_text,'owner',actor);
 select * into existing from public.customer_opening_balances
  where business_id=p_business_id and request_id=p_request_id;
 if found then
  if existing.request_payload is distinct from payload then
   raise exception 'This balance request was already used' using errcode='22023';
  end if;
  return existing.id;
 end if;
 if exists(select 1 from public.customer_opening_balances where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.money_owed where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.deposits where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.crate_obligations where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.bottle_obligations where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.sales where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.customer_payments where business_id=p_business_id and customer_id=p_customer_id)
   or exists(select 1 from public.walk_in_sale_customers where business_id=p_business_id and customer_id=p_customer_id)
 then raise exception 'This customer already has activity. Do not add another opening balance.' using errcode='23505';
 end if;
 insert into private.pilot_brought_forward_context values (txid_current(),p_business_id,p_customer_id,actor,p_request_id,p_amount);
 insert into public.money_owed(business_id,customer_id,amount) values(p_business_id,p_customer_id,p_amount);
 insert into public.customer_opening_balances(business_id,customer_id,request_id,amount,deposit_amount,business_date,note,crates,bottles,request_payload)
   values(p_business_id,p_customer_id,p_request_id,p_amount,0,p_business_date,note_text,'[]','[]',payload)
   returning id into entry_id;
 delete from private.pilot_brought_forward_context where tx=txid_current();
 return entry_id;
end;
$record$;
revoke all on function private.record_pilot_brought_forward(uuid,uuid,uuid,integer,date,text) from public,anon,authenticated,service_role;
grant execute on function private.record_pilot_brought_forward(uuid,uuid,uuid,integer,date,text) to authenticated;

create function public.record_pilot_brought_forward(
 p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_amount integer, p_business_date date, p_note text
) returns uuid language sql volatile security invoker set search_path='' as $write$
 select private.record_pilot_brought_forward($1,$2,$3,$4,$5,$6);
$write$;
revoke all on function public.record_pilot_brought_forward(uuid,uuid,uuid,integer,date,text) from public,anon,authenticated,service_role;
grant execute on function public.record_pilot_brought_forward(uuid,uuid,uuid,integer,date,text) to authenticated;
commit;
