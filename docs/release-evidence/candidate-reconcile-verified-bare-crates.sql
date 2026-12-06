-- Candidate only. The reviewed operation handles bare crates, not bottles,
-- complete brewery pools, or sales. No stock changes on installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.verified_opening_bare_crate_types (
 source_key text primary key,
 label text not null,
 pockets integer not null check(pockets between 1 and 120)
);
insert into private.verified_opening_bare_crate_types values
 ('crate:nb-medium-heineken20','Medium Heineken crate',20),
 ('crate:nb-small-legend24','Small Legend crate',24),
 ('crate:nb-general24','NBL crate',24);
alter table private.verified_opening_bare_crate_types enable row level security;
revoke all on private.verified_opening_bare_crate_types from public,anon,authenticated,service_role;

create table private.opening_bare_crate_transfers (
 business_id uuid not null,
 brewery text not null check(brewery='NB'),
 source_key text not null references private.verified_opening_bare_crate_types(source_key),
 crate_type_id uuid not null,
 request_id uuid not null,
 actor uuid not null references auth.users(id),
 quantity integer not null check(quantity>0),
 review_token text not null,
 transferred_at timestamptz not null default clock_timestamp(),
 primary key (business_id,brewery,source_key),
 unique (business_id,crate_type_id),
 foreign key (business_id,brewery,source_key) references private.owner_opening_return_reserve(business_id,brewery,source_key),
 foreign key (business_id,crate_type_id) references public.crate_types(business_id,id),
 foreign key (business_id,request_id) references private.business_empty_crate_counts(business_id,request_id)
);
alter table private.opening_bare_crate_transfers enable row level security;
revoke all on private.opening_bare_crate_transfers from public,anon,authenticated,service_role;

-- Kept private until an owner-facing release explicitly enables this action.
create function private.reconcile_opening_bare_crate(
 depot uuid, source text, approved_token text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $body$
declare
 owner_id uuid:=auth.uid();
 ref private.verified_opening_bare_crate_types%rowtype;
 previous private.opening_bare_crate_transfers%rowtype;
 target uuid; quantity integer; matches uuid[]; plan jsonb; token text;
 req uuid; logged jsonb; code text:=split_part(source,':',2);
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=depot and m.user_id=owner_id and m.member_kind='owner' and m.status='active'
  and b.legacy_singleton is null and b.status='setup' for share of m for update of b;
 if not found then raise exception 'Depot setup unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||depot::text,0));
 select * into previous from private.opening_bare_crate_transfers t
  where t.business_id=depot and t.brewery='NB' and t.source_key=source;
 if found then
  if approved_token is not null and
    (previous.actor is distinct from owner_id or previous.review_token is distinct from approved_token)
  then raise exception 'This saved count was already transferred' using errcode='40001'; end if;
  return jsonb_build_object('state','posted','source',source,'quantity',previous.quantity);
 end if;
 if not exists(select from private.business_sales_gate where singleton and not enabled for share) then
  raise exception 'Sales must remain off' using errcode='42501';
 end if;
 select * into ref from private.verified_opening_bare_crate_types where source_key=source for share;
 select r.observed_quantity into quantity from private.owner_opening_return_reserve r
  join private.owner_opening_return_receipts o on o.business_id=r.business_id
  where r.business_id=depot and r.brewery='NB' and r.source_key=source and r.disposition='unlinked'
   and exists(select 1 from jsonb_array_elements(o.receipt->'items') i where i->>'key'=source
    and i->>'brewery'='NB' and i->>'kind'='crate' and i->>'disposition'='unlinked'
    and i->'quantity'=to_jsonb(r.observed_quantity))
  for share of r,o;
 if quantity is null or ref.source_key is null then
  return jsonb_build_object('state','blocked','reason','not_verified');
 end if;
 -- Never resolve an identity by pocket count alone. A candidate exact name
 -- without the trusted variant or link is ambiguous, not permission to merge.
 select array_agg(t.id order by t.id) into matches from public.crate_types t
  where t.business_id=depot and (t.variant=code or upper(t.name)=upper(ref.label)
   or exists(select from private.depot_crate_reference_links l
    where l.business_id=depot and l.crate_type_id=t.id and l.crate_code=code));
 if coalesce(cardinality(matches),0)>1 then
  return jsonb_build_object('state','blocked','reason','ambiguous_crate');
 end if;
 target:=matches[1];
 if target is not null and not exists(
   select from public.crate_types t where t.id=target and t.business_id=depot
    and not t.is_legacy and t.empty_family='NB' and t.pocket_count=ref.pockets
    and (t.variant=code or exists(select from private.depot_crate_reference_links l
      where l.business_id=depot and l.crate_type_id=t.id and l.crate_code=code))
    and not exists(select from private.depot_crate_reference_links l where l.business_id=depot
      and l.crate_type_id=t.id and l.crate_code<>code)
   for share of t
 ) then return jsonb_build_object('state','blocked','reason','ambiguous_crate'); end if;
 -- Prior stock can already include these pieces. Never add to it blindly.
 if target is not null and exists(select from public.empty_crate_stock
   where business_id=depot and crate_type_id=target) then
  return jsonb_build_object('state','blocked','reason','stock_already_exists');
 end if;
 plan:=jsonb_build_object('state','ready','businessId',depot,'source',source,
  'label',ref.label,'pockets',ref.pockets,'quantity',quantity,'target',target);
 token:=encode(sha256(convert_to(jsonb_build_array(owner_id,plan)::text,'UTF8')),'hex');
 if approved_token is null then return plan||jsonb_build_object('token',token); end if;
 if approved_token is distinct from token then raise exception 'Refresh the review' using errcode='40001'; end if;
 if target is null then
  target:=public.create_business_crate_type(depot,gen_random_uuid(),ref.label,'NB',ref.pockets,code);
 end if;
 req:=gen_random_uuid();
 logged:=public.count_business_empty_crates(depot,req,target,quantity,0,(now() at time zone 'Africa/Lagos')::date);
 if logged->>'previous' is distinct from '0' or logged->>'quantity' is distinct from quantity::text
 then raise exception 'Crate transfer did not match review' using errcode='23514'; end if;
 insert into private.opening_bare_crate_transfers(business_id,brewery,source_key,crate_type_id,request_id,actor,quantity,review_token)
 values(depot,'NB',source,target,req,owner_id,quantity,token);
 return jsonb_build_object('state','posted','source',source,'quantity',quantity);
end $body$;
revoke all on function private.reconcile_opening_bare_crate(uuid,text,text) from public,anon,authenticated,service_role;
commit;
