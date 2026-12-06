-- Candidate only: record a refund already paid by a depot owner, not an
-- integration that sends money. No public RPC or checkout enablement.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.deposit_refund_payout_receipts (
 business_id uuid not null,
 credit_request_id uuid not null,
 payout_request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 amount integer not null check(amount>0),
 method text not null check(method in ('cash','transfer')),
 transfer_reference text,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (business_id,credit_request_id),
 unique (business_id,payout_request_id),
 foreign key (business_id,credit_request_id) references private.deposit_return_credits(business_id,request_id),
 check ((method='cash' and transfer_reference is null)
    or (method='transfer' and transfer_reference is not null and transfer_reference ~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
);
create unique index deposit_refund_transfer_once
 on private.deposit_refund_payout_receipts(business_id,transfer_reference)
 where transfer_reference is not null;
alter table private.deposit_refund_payout_receipts enable row level security;
revoke all on private.deposit_refund_payout_receipts from public,anon,authenticated,service_role;

create function private.record_owner_deposit_refund_payout(
 p_depot uuid,p_credit uuid,p_request uuid,p_amount integer,p_method text,p_transfer_reference text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $payout$
declare
 actor uuid:=auth.uid();
 credit private.deposit_return_credits%rowtype;
 receipt private.deposit_refund_payout_receipts%rowtype;
 ref text:=nullif(upper(btrim(p_transfer_reference) collate "C"),'');
begin
 -- Deliberately not tied to checkout's sales gate. A customer may already
 -- be owed money even when recording new sales is paused.
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.legacy_singleton is null and b.status='active'
   and m.user_id=actor and m.member_kind='owner' and m.status='active' for share of m,b;
 if not found then raise exception 'Depot refund unavailable' using errcode='42501'; end if;
 if p_credit is null or p_request is null or p_amount is null or p_amount<=0
  or p_method is null or p_method not in ('cash','transfer')
  or (p_method='cash' and ref is not null)
  or (p_method='transfer' and (ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
 then raise exception 'Enter the refund amount and payment evidence' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-deposit-refund:'||p_depot::text||':'||p_request::text,0));
 select * into receipt from private.deposit_refund_payout_receipts
  where business_id=p_depot and payout_request_id=p_request;
 if found then
  if (receipt.credit_request_id,receipt.actor_id,receipt.amount,receipt.method,receipt.transfer_reference)
     is distinct from (p_credit,actor,p_amount,p_method,ref)
  then raise exception 'The saved refund differs from this retry' using errcode='40001'; end if;
 else
  -- This lock serializes varying request IDs against the same verified credit.
  select * into credit from private.deposit_return_credits
   where business_id=p_depot and request_id=p_credit for update;
  if not found then raise exception 'Verified refund credit unavailable' using errcode='42501'; end if;
  if exists(select from private.deposit_refund_payout_receipts
   where business_id=p_depot and credit_request_id=p_credit)
  then raise exception 'This refund has already been recorded' using errcode='40001'; end if;
  if p_amount is distinct from credit.amount
  then raise exception 'Payment must match the verified refund credit' using errcode='22023'; end if;
  begin
   insert into private.deposit_refund_payout_receipts(business_id,credit_request_id,payout_request_id,
    actor_id,amount,method,transfer_reference) values(p_depot,p_credit,p_request,actor,p_amount,p_method,ref)
   returning * into receipt;
  exception when unique_violation then
   raise exception 'This refund or transfer reference is already recorded' using errcode='40001';
  end;
 end if;
 return jsonb_build_object('state','owner_recorded','creditId',receipt.credit_request_id,
  'payoutId',receipt.payout_request_id,'amount',receipt.amount,'method',receipt.method,'recordedAt',receipt.recorded_at);
end $payout$;
revoke all on function private.record_owner_deposit_refund_payout(uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;

commit;
