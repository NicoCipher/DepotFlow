-- Disposable-only candidate. Record money already paid; never send it.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create table private.packing_refund_paid (
 business_id uuid not null, return_request_id uuid not null, payout_request_id uuid not null,
 actor_id uuid not null references auth.users(id), amount integer not null check(amount>0),
 method text not null, transfer_reference text, recorded_at timestamptz not null default clock_timestamp(),
 primary key(business_id,return_request_id), unique(business_id,payout_request_id),
 foreign key(business_id,return_request_id) references private.owner_packing_returns(business_id,request_id),
 check ((method='cash' and transfer_reference is null) or
        (method='transfer' and transfer_reference is not null and transfer_reference ~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
);
alter table private.packing_refund_paid enable row level security;
revoke all on private.packing_refund_paid from public,anon,authenticated,service_role;

-- Keep ordinary and packing refunds distinct, but enforce one use of a bank
-- reference across both ledgers with one unique key, including concurrent writes.
create table private.depot_refund_transfer_claims (
 business_id uuid not null, transfer_reference text not null,
 primary key(business_id,transfer_reference)
);
alter table private.depot_refund_transfer_claims enable row level security;
revoke all on private.depot_refund_transfer_claims from public,anon,authenticated,service_role;
lock table private.deposit_refund_payout_receipts in share row exclusive mode;
insert into private.depot_refund_transfer_claims (business_id,transfer_reference)
 select business_id,transfer_reference from private.deposit_refund_payout_receipts where transfer_reference is not null;

create function private.claim_depot_refund_transfer() returns trigger
language plpgsql set search_path='' as $claim$
begin
 if new.transfer_reference is not null then
  insert into private.depot_refund_transfer_claims values(new.business_id,new.transfer_reference);
 end if;
 return new;
end
$claim$;
revoke all on function private.claim_depot_refund_transfer() from public,anon,authenticated,service_role;
create trigger claim_ordinary_refund_transfer before insert on private.deposit_refund_payout_receipts
 for each row execute function private.claim_depot_refund_transfer();
create trigger claim_packing_refund_transfer before insert on private.packing_refund_paid
 for each row execute function private.claim_depot_refund_transfer();

create function private.record_packing_refund_paid(
 p_business uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql volatile set search_path='' as $pay$
declare
 v_actor uuid:=auth.uid();
 v_ref text:=nullif(upper(btrim(p_ref) collate "C"),'');
 v_credit integer;
 v_saved private.packing_refund_paid%rowtype;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business and b.legacy_singleton is null and b.status='active'
  and m.user_id=v_actor and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Packing refund unavailable' using errcode='42501'; end if;
 if p_customer is null or p_return is null or p_request is null or p_amount is null or p_amount<1
  or p_method is null or p_method not in ('cash','transfer') or (p_method='cash' and v_ref is not null)
  or (p_method='transfer' and (v_ref is null or v_ref !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
 then raise exception 'Check payout amount and payment evidence' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('packing-refund:'||p_business||':'||p_request,0));
 select e.refund_eligible into v_credit
 from private.owner_packing_returns r
 join private.packing_crate_returns e using (business_id,request_id)
 join private.packing_crate_loans l using (business_id,sale_id,crate_type_id)
 where r.business_id=p_business and r.request_id=p_return and l.customer_id=p_customer
 for update of r;
 if not found or v_credit=0 then raise exception 'Packing refund unavailable' using errcode='42501'; end if;
 select * into v_saved from private.packing_refund_paid where business_id=p_business and payout_request_id=p_request;
 if found then
  if (v_saved.return_request_id,v_saved.actor_id,v_saved.amount,v_saved.method,v_saved.transfer_reference)
    is distinct from (p_return,v_actor,p_amount,p_method,v_ref)
  then raise exception 'The saved refund differs from this retry' using errcode='40001'; end if;
 else
  if p_amount<>v_credit then raise exception 'Payment must match the packing refund due' using errcode='22023'; end if;
  begin
   insert into private.packing_refund_paid (business_id,return_request_id,payout_request_id,actor_id,amount,method,transfer_reference)
   values(p_business,p_return,p_request,v_actor,p_amount,p_method,v_ref) returning * into v_saved;
  exception when unique_violation then raise exception 'This refund or transfer reference is already recorded' using errcode='40001';
  end;
 end if;
 return jsonb_build_object('state','owner_recorded','returnId',v_saved.return_request_id,
  'payoutId',v_saved.payout_request_id,'amount',v_saved.amount,'method',v_saved.method,'recordedAt',v_saved.recorded_at);
end
$pay$;
revoke all on function private.record_packing_refund_paid(uuid,uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;
-- Return evidence follows the exact returned crate, not an aggregate customer balance.
create function private.preview_owner_packing_refunds(p_business uuid,p_customer uuid,p_sale uuid)
 returns jsonb language plpgsql stable set search_path='' as $preview$
begin
 perform private.preview_owner_packing_return(p_business,p_customer,p_sale);
 return coalesce((
   select jsonb_agg(jsonb_build_object('returnId',e.request_id,'amount',e.refund_eligible,
      'paid',f.return_request_id is not null) order by e.request_id)
   from private.owner_packing_returns r
   join private.packing_crate_returns e using (business_id,request_id)
   join private.packing_crate_loans l using (business_id,sale_id,crate_type_id)
   left join private.packing_refund_paid f on f.business_id=e.business_id and f.return_request_id=e.request_id
   where e.business_id=p_business and e.sale_id=p_sale and l.customer_id=p_customer and e.refund_eligible>0
 ),'[]'::jsonb);
end;
$preview$;
revoke all on function private.preview_owner_packing_refunds(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
