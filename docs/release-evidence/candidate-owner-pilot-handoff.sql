-- Candidate only, after scoped full checkout. Installs no active depot or pilot.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_pilot_owner_confirmations (
 business_id uuid not null references private.businesses(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 review_token text not null check(review_token ~ '^[a-f0-9]{64}$'),
 snapshot jsonb not null,
 confirmed_at timestamptz not null default clock_timestamp(),
 primary key(business_id,request_id)
);
create table private.depot_pilot_opening_activations (
 business_id uuid primary key references private.businesses(id),
 confirmation_id uuid not null,
 activation_tx bigint not null,
 activated_at timestamptz not null default clock_timestamp(),
 foreign key(business_id,confirmation_id) references private.depot_pilot_owner_confirmations(business_id,request_id)
);
alter table private.depot_pilot_owner_confirmations enable row level security;
alter table private.depot_pilot_opening_activations enable row level security;
revoke all on private.depot_pilot_owner_confirmations,private.depot_pilot_opening_activations from public,anon,authenticated,service_role;

create function private.depot_pilot_review_snapshot(p_depot uuid)
returns jsonb language sql stable security definer set search_path='' as $snapshot$
 with drinks as (
  select r.receipt from private.owner_starting_stock_receipts r where r.business_id=p_depot
 ), returns as (
  select r.receipt from private.owner_opening_return_receipts r where r.business_id=p_depot
 ), expected_drinks as (
  select i->>'productId' as resource,(i->>'total')::integer as quantity,(i->>'pack')::integer as pack,
   (i->>'selling')::integer as price,i->>'name' as name,(i->>'full')::integer as full,(i->>'loose')::integer as loose
  from drinks d cross join lateral jsonb_array_elements(d.receipt->'posted') i
 ), actual_drinks as (
  select s.product_id::text as resource,s.total_bottles as quantity,p.is_active,p.bottles_per_crate as pack,p.full_crate_price as price
  from public.stock s left join public.products p on p.business_id=s.business_id and p.id=s.product_id
  where s.business_id=p_depot
 ), transfers as (
  select t.brewery,t.source_key,t.crate_type_id::text as resource,t.quantity from private.opening_bare_crate_transfers t
  where t.business_id=p_depot
 ), expected_empties as (
  select i->>'kind' as kind,i->>'resource' as resource,(i->>'quantity')::integer as quantity,i->>'label' as label
  from returns e cross join lateral jsonb_array_elements(e.receipt->'items') i where i->>'disposition'='exact'
  union all
  select 'crate',t.resource,t.quantity,ct.name from transfers t left join public.crate_types ct
    on ct.business_id=p_depot and ct.id::text=t.resource
 ), actual_empties as (
  select 'crate' as kind,s.crate_type_id::text as resource,s.quantity from public.empty_crate_stock s where s.business_id=p_depot
  union all
  select 'bottle',s.bottle_type,s.quantity from public.empty_bottle_stock s where s.business_id=p_depot
 ), held as (
  select i->>'brewery' as brewery,i->>'key' as key,i->>'kind' as kind,i->>'label' as label,
   i->>'disposition' as disposition,(i->>'quantity')::integer as quantity
  from returns e cross join lateral jsonb_array_elements(e.receipt->'items') i
  where i->>'disposition' in ('unlinked','brewery_pool')
 ), reserve as (
  select r.brewery,r.source_key as key,r.disposition,r.observed_quantity as quantity
  from private.owner_opening_return_reserve r where r.business_id=p_depot
 ), reserve_diff as (
  (select brewery,key,disposition,quantity from held except select * from reserve)
  union all
  (select * from reserve except select brewery,key,disposition,quantity from held)
 ), results as (
  select coalesce(exists(select 1 from drinks where receipt->>'state'='posted'),false)
    and exists(select 1 from returns where receipt->>'state'='posted')
    and exists(select 1 from expected_drinks)
    and not exists(select 1 from expected_drinks group by resource having count(*)<>1 or resource is null)
    and not exists(select 1 from expected_empties group by kind,resource having count(*)<>1 or resource is null)
    and not exists(select 1 from expected_drinks e full join actual_drinks a using(resource)
      where case when e.resource is null then coalesce(a.quantity,0)<>0 else
       e.quantity is null or e.full is null or e.loose is null or e.quantity::bigint is distinct from (e.full::bigint*e.pack+e.loose) or e.quantity is distinct from a.quantity or e.pack is distinct from a.pack or
       e.price<=0 or e.price is distinct from a.price or a.is_active is distinct from true end)
    and not exists(select 1 from expected_empties e full join actual_empties a using(kind,resource)
      where coalesce(e.quantity,0) is distinct from coalesce(a.quantity,0))
    and not exists(select 1 from reserve_diff)
    and not exists(select 1 from transfers t left join held h on h.brewery=t.brewery and h.key=t.source_key
      where h.kind is distinct from 'crate' or h.disposition is distinct from 'unlinked' or h.quantity is distinct from t.quantity)
    and not exists(select 1 from public.sales s where s.business_id=p_depot) as matches
 )
 select jsonb_build_object(
   'matches',results.matches,
   'drinks',coalesce((select jsonb_agg(to_jsonb(e) order by e.name,e.resource) from expected_drinks e),'[]'::jsonb),
   'checkedZero',coalesce((select receipt->'deferredCheckedZero' from drinks),'[]'::jsonb),
   'exactEmpties',coalesce((select jsonb_agg(to_jsonb(e) order by e.kind,e.resource) from expected_empties e),'[]'::jsonb),
   'held',coalesce((select jsonb_agg(to_jsonb(h) order by h.brewery,h.key) from held h
     where not exists(select 1 from transfers t where t.brewery=h.brewery and t.source_key=h.key)),'[]'::jsonb),
   'drinkReceipt', (select receipt from drinks),
   'emptiesReceipt', (select receipt from returns))
 from results;
$snapshot$;
revoke all on function private.depot_pilot_review_snapshot(uuid) from public,anon,authenticated,service_role;

-- An owner may inspect and attest; this RPC never moves stock or opens sales.
-- The private digest covers the full snapshot, but raw IDs/receipts aren't exposed.
create function public.review_depot_pilot_opening(p_depot uuid,p_request uuid default null,p_token text default null,
 p_stock_checked boolean default false,p_keep_held_separate boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $review$
declare
 actor uuid:=auth.uid(); s jsonb; token text; r private.depot_pilot_owner_confirmations%rowtype; shown jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_depot and m.user_id=actor and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Depot review is unavailable' using errcode='42501'; end if;
 s:=private.depot_pilot_review_snapshot(p_depot);
 token:=encode(sha256(convert_to(jsonb_build_array(p_depot,actor,s)::text,'UTF8')),'hex');
 if p_request is null and p_token is null then
  select coalesce(jsonb_agg(jsonb_build_object('drink',d->>'name','bottles',d->'quantity','pack',d->'pack',
   'cratePrice',d->'price','full',d->'full','loose',d->'loose') order by d->>'name',d->>'resource'),'[]'::jsonb) into shown from jsonb_array_elements(s->'drinks') d;
  return jsonb_build_object('countsMatch',s->'matches','reviewToken',token,'drinks',shown,
   'saved',exists(select 1 from private.depot_pilot_owner_confirmations c where c.business_id=p_depot
    and c.actor_id=actor and c.review_token=token and c.confirmed_at>=clock_timestamp()-interval '24 hours'),
   'checkedZero',jsonb_array_length(s->'checkedZero'),
   'exactEmpties',(select coalesce(jsonb_agg(e-'resource' order by e->>'kind',e->>'label'),'[]') from jsonb_array_elements(s->'exactEmpties') e),
   'held',(select coalesce(jsonb_agg(h-'key' order by h->>'brewery',h->>'label'),'[]') from jsonb_array_elements(s->'held') h));
 end if;

 if p_request is null or p_token is null or p_stock_checked is distinct from true
  or (jsonb_array_length(s->'held')>0 and p_keep_held_separate is distinct from true)
 then raise exception 'Confirm the physical stock and any held empties before saving' using errcode='22023'; end if;
 if s->>'matches' is distinct from 'true' or p_token is distinct from token
 then raise exception 'Opening records changed or do not match. Review again.' using errcode='40001'; end if;
 select * into r from private.depot_pilot_owner_confirmations where business_id=p_depot and request_id=p_request;
 if found then
  if r.actor_id is distinct from actor or r.review_token is distinct from token then
   raise exception 'This request belongs to another review' using errcode='22023'; end if;
  return jsonb_build_object('state','saved','replayed',true);
 end if;
 insert into private.depot_pilot_owner_confirmations (business_id,request_id,actor_id,review_token,snapshot)
 values(p_depot,p_request,actor,token,s);
 return jsonb_build_object('state','saved','replayed',false);
end $review$;
revoke all on function public.review_depot_pilot_opening(uuid,uuid,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.review_depot_pilot_opening(uuid,uuid,text,boolean,boolean) to authenticated;

-- Replace the unconditional hold only with same-transaction, per-depot audited
-- approval. Unrelated activation routes still hit exactly the same hold.
do $install$
begin
 if md5(pg_get_functiondef('private.guard_owner_starting_stock_activation()'::regprocedure))
  is distinct from 'ac3b22e76e6b273919c8ce51af450167'
 then raise exception 'Opening stock guard changed'; end if;
end $install$;
create or replace function private.guard_owner_starting_stock_activation() returns trigger
language plpgsql security definer set search_path='' as $hold$
begin
 if new.status='active' and old.status is distinct from new.status
   and exists(select from private.owner_starting_stock_receipts where business_id=new.id)
   and not exists(select from private.depot_pilot_opening_activations
      where business_id=new.id and activation_tx=txid_current())
 then raise exception 'Opening sales requires a verified operational release' using errcode='42501'; end if;
 return new;
end $hold$;

-- Operator only, not exposed to Supabase app roles. Activates business status;
-- the pilot switch stays paused. Never call from a production test.
create function private.activate_reviewed_depot_pilot(p_depot uuid,p_confirmation uuid)
returns void language plpgsql volatile security definer set search_path='' as $activate$
declare v private.depot_pilot_owner_confirmations%rowtype;
begin
 select * into v from private.depot_pilot_owner_confirmations where business_id=p_depot and request_id=p_confirmation;
 if not found then raise exception 'A saved owner review is required' using errcode='42501'; end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.user_id=v.actor_id and m.business_id=p_depot and m.status='active' and m.member_kind='owner'
  and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'The reviewed depot or owner is no longer eligible' using errcode='42501'; end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Broad checkout must be paused' using errcode='42501'; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then raise exception 'Broad payments must be paused' using errcode='42501'; end if;
 perform 1 from private.full_checkout_pilot where singleton and business_id=p_depot and not enabled for share;
 if not found then raise exception 'Select this depot for the paused pilot first' using errcode='42501'; end if;
 if v.confirmed_at < clock_timestamp()-interval '24 hours'
  or v.snapshot is distinct from private.depot_pilot_review_snapshot(p_depot)
 then raise exception 'The owner must review the opening again' using errcode='40001'; end if;
 insert into private.depot_pilot_opening_activations(business_id,confirmation_id,activation_tx)
 values(p_depot,p_confirmation,txid_current());
 update private.businesses set status='active' where id=p_depot and status='setup';
 if not found then raise exception 'The depot status changed' using errcode='40001'; end if;
end $activate$;
revoke all on function private.activate_reviewed_depot_pilot(uuid,uuid) from public,anon,authenticated,service_role;
commit;
