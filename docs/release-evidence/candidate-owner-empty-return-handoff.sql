-- Carry forward saved empty returns after filled-drink opening. This
-- candidate never treats a brewery pool as a crate or a checkout credit.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.owner_opening_return_receipts (
 business_id uuid primary key references private.owner_starting_stock_receipts(business_id),
 actor_id uuid not null references auth.users(id),
 token text not null,
 receipt jsonb not null,
 posted_at timestamptz not null default clock_timestamp()
);
create table private.owner_opening_return_reserve (
 business_id uuid not null references private.owner_opening_return_receipts(business_id),
 brewery text not null check(brewery in ('NB','IB','GN')),
 source_key text not null,
 disposition text not null check(disposition in ('brewery_pool','unlinked')),
 observed_quantity integer not null check(observed_quantity>0),
 primary key(business_id,brewery,source_key)
);
alter table private.owner_opening_return_receipts enable row level security;
alter table private.owner_opening_return_reserve enable row level security;
revoke all on private.owner_opening_return_receipts,private.owner_opening_return_reserve
 from public,anon,authenticated,service_role;

create function public.owner_empty_return_handoff(p_business_id uuid,p_review_token text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $returns$
declare actor uuid:=auth.uid(); opening jsonb; draft private.depot_opening_returns%rowtype;
 prior private.owner_opening_return_receipts%rowtype; counts jsonb; ref integer;
 entry record; line jsonb; items jsonb:='[]'; recorded jsonb:='[]'; token text; disposition text;
 resource text; type_count integer; observed integer; actual integer;
 day date:=(now() at time zone 'Africa/Lagos')::date; review jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner' and m.status='active'
   and b.legacy_singleton is null and b.status='setup' for share of m for update of b;
 if not found then raise exception 'Depot setup unavailable' using errcode='42501'; end if;
 if p_review_token is not null and p_review_token !~ '^[a-f0-9]{64}$' then
  raise exception 'Review the saved empty returns again' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select * into prior from private.owner_opening_return_receipts where business_id=p_business_id;
 if found then
  if p_review_token is null or (prior.actor_id=actor and prior.token=p_review_token) then
   return prior.receipt-'counts'-'sourceRevision'-'referenceVersion'-'writeResults'; end if;
  raise exception 'Empty returns were already posted from another review' using errcode='40001';
 end if;
 select receipt into opening from private.owner_starting_stock_receipts where business_id=p_business_id;
 if not found then return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','starting_stock'); end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Sales must remain off' using errcode='42501'; end if;
 if not (exists(select from private.legacy_write_scope_gate where enabled)
  and exists(select from private.business_physical_opening_gate where enabled)
  and exists(select from private.business_crate_count_gate where enabled)
  and exists(select from private.business_bottle_count_gate where enabled)) then
  return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','counting_unavailable'); end if;
 -- No prior inventory from a different writer may be overwritten or counted twice.
 if exists(select from public.empty_crate_stock where business_id=p_business_id)
 or exists(select from public.empty_bottle_stock where business_id=p_business_id)
 or exists(select from private.business_physical_opening_lines where business_id=p_business_id and kind in ('crate','bottle'))
 then return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','previous_opening'); end if;

 select * into draft from private.depot_opening_returns where business_id=p_business_id for share;
 counts:=opening#>'{returns,counts}'; ref:=(opening#>>'{returns,version}')::integer;
 if draft.revision is null or draft.revision::text is distinct from opening#>>'{returns,revision}'
  or counts is distinct from draft.counts or ref is distinct from draft.reference_version
  or ref is distinct from (select max(version) from private.crate_reference_releases)
  or jsonb_typeof(counts) is distinct from 'object' or opening#>>'{returns,legacyNeedsRecount}' is distinct from 'false'
 then return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','source_changed'); end if;
 if not (counts ?& array['NB','IB','GN']) or (select count(*) from jsonb_object_keys(counts))<>3
  or exists(select from jsonb_each(counts) g where jsonb_typeof(g.value) is distinct from 'object') then
  return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','source_changed'); end if;

 for entry in
  select g.key as brewery,k.key as source_key,k.value as quantity,o.kind,o.label
  from jsonb_each(counts) g cross join lateral jsonb_each(g.value) k
  left join private.opening_return_options(ref) o on (o.key,o.brewery)=(k.key,g.key)
  order by g.key,k.key
 loop
  if entry.kind is null or entry.label is null or jsonb_typeof(entry.quantity)<>'number'
    or entry.quantity::text !~ '^[0-9]{1,10}$' or entry.quantity::text::numeric>2147483647
  then return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','source_changed'); end if;
  observed:=entry.quantity::text::integer;
  if observed=0 then continue; end if;
  resource:=null; type_count:=0;
  if entry.kind='crate' then
   select count(*),min(t.id::text) into type_count,resource
   from private.depot_crate_reference_links l join public.crate_types t
    on (t.business_id,t.id)=(l.business_id,l.crate_type_id)
   join private.crate_reference_types r on (r.version,r.code)=(l.version,l.crate_code)
   where l.business_id=p_business_id and l.version=ref and l.crate_code=split_part(entry.source_key,':',2)
    and t.is_legacy is false and r.pockets is not null and r.pockets=t.pocket_count and r.brewery=t.empty_family;
  elsif entry.kind='bottle' then
   select count(*),min(p.bottle_type) into type_count,resource
   from private.depot_drink_reference_links l join public.products p
    on (p.business_id,p.id)=(l.business_id,l.product_id)
   join private.crate_reference_drinks r on (r.version,r.catalogue_id)=(l.version,l.catalogue_id)
   where l.business_id=p_business_id and l.version=ref and l.catalogue_id::text=split_part(entry.source_key,':',2)
    and p.bottles_returnable is true and p.size=r.bottle_size and r.setup_ready
    and nullif(btrim(p.bottle_type),'') is not null;
  end if;
  disposition:=case when entry.kind='complete' then 'brewery_pool'
     when type_count=1 and resource is not null then 'exact' else 'unlinked' end;
  items:=items||jsonb_build_array(jsonb_build_object('brewery',entry.brewery,'key',entry.source_key,
   'kind',entry.kind,'label',entry.label,'quantity',observed,'disposition',disposition,
   'resource',case when disposition='exact' then resource end));
 end loop;
 if exists(select from jsonb_array_elements(items) i group by i->>'brewery',i->>'key' having count(*)>1)
 or exists(select from jsonb_array_elements(items) i where i->>'disposition'='exact'
  group by i->>'kind',i->>'resource' having count(*)>1)
 then return jsonb_build_object('state','blocked','businessId',p_business_id,'reason','ambiguous_identity'); end if;
 review:=jsonb_build_object('businessId',p_business_id,'state','ready','items',items,
  'counts',counts,'sourceRevision',draft.revision,'referenceVersion',ref,'effectiveOn',day);
 token:=encode(sha256(convert_to(jsonb_build_array(actor,review)::text,'UTF8')),'hex');
 if p_review_token is null then return (review-'counts'-'sourceRevision'-'referenceVersion')||jsonb_build_object('token',token); end if;
 if p_review_token is distinct from token then raise exception 'Returns review changed; reload before posting' using errcode='40001'; end if;
 -- The existing opening writer provides inventory locks, exact owner checks,
 -- and one opening event per physical resource. Any failure rolls back all.
 for line in select value from jsonb_array_elements(items) where value->>'disposition'='exact' loop
  recorded:=recorded||jsonb_build_array(public.record_business_physical_opening(p_business_id,gen_random_uuid(),
   line->>'kind',line->>'resource',(line->>'quantity')::integer,0,0,day));
  if line->>'kind'='crate' then
   select quantity into actual from public.empty_crate_stock where business_id=p_business_id and crate_type_id=(line->>'resource')::uuid;
  else
   select quantity into actual from public.empty_bottle_stock where business_id=p_business_id and bottle_type=line->>'resource';
  end if;
  if actual is distinct from (line->>'quantity')::integer then raise exception 'Posted empty stock differs from review' using errcode='23514'; end if;
 end loop;
 review:=review||jsonb_build_object('state','posted','writeResults',recorded);
 insert into private.owner_opening_return_receipts(business_id,actor_id,token,receipt)
 values(p_business_id,actor,token,review);
 insert into private.owner_opening_return_reserve(business_id,brewery,source_key,disposition,observed_quantity)
 select p_business_id,i->>'brewery',i->>'key',i->>'disposition',(i->>'quantity')::integer
 from jsonb_array_elements(items) i where i->>'disposition'<>'exact';
 return review-'counts'-'sourceRevision'-'referenceVersion'-'writeResults';
end $returns$;
revoke all on function public.owner_empty_return_handoff(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.owner_empty_return_handoff(uuid,text) to authenticated;
commit;
