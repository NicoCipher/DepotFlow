-- Draft companion to checkout-after-activation. Apply only as a staged release.
-- No business is activated by installation. Existing pilot audits remain pilot-only.
begin;
set local lock_timeout='5s';

alter table private.depot_pilot_opening_activations
  add column activation_path text not null default 'pilot'
  check (activation_path in ('pilot','invited_owner'));

create or replace function private.depot_has_reviewed_activation(p_business_id uuid)
returns boolean language sql stable set search_path='' as $eligible$
 select exists (
   select 1 from private.businesses b
    where b.id=p_business_id and b.status='active' and b.legacy_singleton is not true
      and (exists(select 1 from private.business_opening_activations a where a.business_id=b.id)
        or exists(select 1 from private.depot_pilot_opening_activations a
          where a.business_id=b.id and a.activation_path='invited_owner'))
 );
$eligible$;

-- The writer locks exactly the same audit record that made the depot eligible.
do $locker$
declare source text; anchor constant text:=$old$ perform 1 from private.businesses b
  join private.business_opening_activations a on a.business_id=b.id
  where b.id=p_business_id and b.status='active' and b.legacy_singleton is not true
  for share of b,a;
 return found;$old$;
begin
 source:=pg_get_functiondef('private.lock_full_checkout_pilot(uuid)'::regprocedure);
 if length(source)-length(replace(source,anchor,''))<>length(anchor)
 then raise exception 'Checkout rollout lock baseline changed'; end if;
 execute replace(source,anchor,$new$ perform 1 from private.businesses b
  where b.id=p_business_id and b.status='active' and b.legacy_singleton is not true for share;
 if not found then return false; end if;
 perform 1 from private.business_opening_activations where business_id=p_business_id for share;
 if found then return true; end if;
 perform 1 from private.depot_pilot_opening_activations
   where business_id=p_business_id and activation_path='invited_owner' for share;
 return found;$new$);
end $locker$;

create function public.activate_invited_depot_after_posted_review(p_depot uuid,p_review_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $activate$
declare
 actor uuid:=auth.uid();
 state text;
 selected uuid;
 review private.depot_pilot_owner_confirmations%rowtype;
 snapshot jsonb;
begin
 if actor is null or p_depot is null or p_review_token is null or p_review_token !~ '^[a-f0-9]{64}$'
 then raise exception 'Opening activation is unavailable' using errcode='42501'; end if;

 -- Match checkout lock order. Never widen the singleton pilot to the new cohort.
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Opening activation is paused' using errcode='42501'; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then raise exception 'Opening activation is paused' using errcode='42501'; end if;
 select business_id into selected from private.full_checkout_pilot where singleton for share;
 if not found or selected=p_depot then raise exception 'Opening activation is unavailable' using errcode='42501'; end if;
 perform 1 from private.depot_checkout_rollout where singleton and enabled for share;
 if not found then raise exception 'Opening activation is paused' using errcode='42501'; end if;
 perform 1 from private.business_activation_gate where singleton and enabled for share;
 if not found then raise exception 'Opening activation is paused' using errcode='42501'; end if;

 select b.status into state from private.businesses b
 join private.business_memberships m on m.business_id=b.id
 where b.id=p_depot and b.legacy_singleton is null
  and m.user_id=actor and m.status='active' and m.member_kind='owner'
 for share of m for update of b;
 if not found then raise exception 'Opening activation is unavailable' using errcode='42501'; end if;
 if state='active' then
   if exists(select 1 from private.depot_pilot_opening_activations a
     join private.depot_pilot_owner_confirmations c on c.business_id=a.business_id and c.request_id=a.confirmation_id
     where a.business_id=p_depot and a.activation_path='invited_owner' and c.actor_id=actor and c.review_token=p_review_token)
   then return jsonb_build_object('businessId',p_depot,'activated',true,'replayed',true); end if;
   raise exception 'Opening activation is unavailable' using errcode='42501';
 end if;
 if state<>'setup' or not private.can_use_invited_depot_setup(p_depot)
 then raise exception 'Opening activation is unavailable' using errcode='42501'; end if;
 -- Lock the provisioned invitation as eligibility evidence, separately from membership.
 perform 1 from private.business_invitation_requests i where i.business_id=p_depot
   and i.status='provisioned' and i.provisioned_at is not null for share;
 if not found then raise exception 'Opening activation is unavailable' using errcode='42501'; end if;

 select * into review from private.depot_pilot_owner_confirmations c
 where c.business_id=p_depot and c.actor_id=actor and c.review_token=p_review_token
 order by c.confirmed_at desc,c.request_id limit 1 for share;
 if not found or review.confirmed_at<clock_timestamp()-interval '24 hours'
 then raise exception 'Save your opening review before activating' using errcode='42501'; end if;
 snapshot:=private.depot_pilot_review_snapshot(p_depot);
 if snapshot->>'matches' is distinct from 'true' or review.snapshot is distinct from snapshot
 then raise exception 'Opening changed. Review it again.' using errcode='40001'; end if;
 insert into private.depot_pilot_opening_activations(business_id,confirmation_id,activation_tx,activation_path)
 values(p_depot,review.request_id,txid_current(),'invited_owner');
 update private.businesses set status='active' where id=p_depot and status='setup';
 if not found then raise exception 'Depot status changed' using errcode='40001'; end if;
 return jsonb_build_object('businessId',p_depot,'activated',true,'replayed',false);
end $activate$;
revoke all on function public.activate_invited_depot_after_posted_review(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.activate_invited_depot_after_posted_review(uuid,text) to authenticated;
commit;
