-- Disposable rehearsal only: classification of grouped opening returns.
-- There is intentionally no operational posting, sale/return credit or gate change.
begin;

create table private.held_return_pool_gate (
 business_id uuid primary key references private.businesses(id),
 enabled boolean not null default false
);
create table private.held_return_pool_sources (
 business_id uuid primary key references private.businesses(id),
 revision uuid not null,
 reference_version integer not null references private.crate_reference_releases(version),
 observation jsonb not null check(jsonb_typeof(observation)='object')
);
create table private.held_return_pool_claims (
 business_id uuid not null references private.held_return_pool_sources(business_id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 lot text not null,
 brewery text not null check(brewery in ('NB','IB','GN')),
 crate_code text not null,
 set_count integer not null check(set_count between 1 and 999999999),
 bottles jsonb not null check(jsonb_typeof(bottles)='object'),
 request_payload jsonb not null,
 result jsonb not null,
 primary key(business_id,request_id),
 unique(business_id,lot)
);
alter table private.held_return_pool_gate enable row level security;
alter table private.held_return_pool_sources enable row level security;
alter table private.held_return_pool_claims enable row level security;
revoke all on private.held_return_pool_gate, private.held_return_pool_sources, private.held_return_pool_claims
 from public,anon,authenticated,service_role;

-- Returns the stored revision and raw original observations. The original pool
-- number is not a physical type. An absent brewery is uncounted, not zero.
create function public.read_held_return_pool(p_business_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare draft private.depot_opening_returns%rowtype; saved private.held_return_pool_sources%rowtype;
 source_counts jsonb; refs integer; source_rev uuid; result jsonb; lots jsonb;
begin
 if not private.owns_new_business(p_business_id)
    or not exists(select from private.held_return_pool_gate where business_id=p_business_id and enabled)
    or not exists(select from private.businesses where id=p_business_id and status='setup' and legacy_singleton is null)
 then raise exception 'Held returns review unavailable' using errcode='42501'; end if;
 select * into draft from private.depot_opening_returns where business_id=p_business_id;
 select * into saved from private.held_return_pool_sources where business_id=p_business_id;
 source_counts:=coalesce(saved.observation,draft.counts,'{}'::jsonb);
 refs:=coalesce(saved.reference_version,draft.reference_version);
 source_rev:=coalesce(saved.revision,draft.revision);
 select jsonb_agg(jsonb_build_object(
     'brewery',b.code,'counted',source_counts ? b.code,
     'observedComplete',case when source_counts ? b.code then coalesce((source_counts->b.code->>('complete:'||lower(b.code)))::bigint,0) end,
     'classifiedComplete',coalesce(c.claimed,0),
     'unclassifiedComplete',case when source_counts ? b.code then coalesce((source_counts->b.code->>('complete:'||lower(b.code)))::bigint,0)-coalesce(c.claimed,0) end
   ) order by b.code) into result
 from (values ('NB'),('IB'),('GN')) b(code)
 left join lateral (
   select sum(set_count) as claimed from private.held_return_pool_claims where business_id=p_business_id and brewery=b.code
 ) c on true;
 select coalesce(jsonb_agg(jsonb_build_object('lot',lot,'brewery',brewery,'crateCode',crate_code,
   'sets',set_count,'bottlesPerSet',bottles) order by lot),'[]'::jsonb) into lots
 from private.held_return_pool_claims where business_id=p_business_id;
 return jsonb_build_object('businessId',p_business_id,'sourceRevision',source_rev,'referenceVersion',refs,
  'needsReassessment',((source_rev is not null and refs is distinct from (select max(version) from private.crate_reference_releases))
     or (saved.revision is not null and (draft.revision is distinct from saved.revision or draft.counts is distinct from saved.observation))),
  'breweries',result,'originalObservation',source_counts,'classifiedLots',lots,'operationalPosting',false);
end;
$$;
revoke all on function public.read_held_return_pool(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_held_return_pool(uuid) to authenticated;

-- A lot is a physically marked group of equally composed sets. Each stays
-- attributed to its exact crate and bottle UUIDs. No loose or bare rows are
-- deducted, and no interchange, obligations, deposits or operational quantities
-- are written. Duplicate UUID or lot cannot use the same portion twice.
create function public.record_held_return_pool_sort(
 p_business_id uuid,p_revision uuid,p_request_id uuid,p_lot text,p_brewery text,p_crate_code text,p_set_count integer,p_bottles jsonb
) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare draft private.depot_opening_returns%rowtype; saved private.held_return_pool_sources%rowtype;
 prior private.held_return_pool_claims%rowtype; pack private.crate_reference_types%rowtype;
 actor uuid:=auth.uid(); payload jsonb; response jsonb; observed bigint; taken bigint; total bigint; kinds integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Held returns review unavailable' using errcode='42501'; end if;
 perform 1 from private.held_return_pool_gate where business_id=p_business_id and enabled for share;
 if not found then raise exception 'Held returns review unavailable' using errcode='42501'; end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Sales must remain off in this rehearsal' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if p_revision is null or p_request_id is null or coalesce(p_lot,'') !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'
  or coalesce(p_brewery,'') not in ('NB','IB','GN') or p_set_count is null or p_set_count not between 1 and 999999999
  or jsonb_typeof(p_bottles) is distinct from 'object' or p_bottles='{}'::jsonb or octet_length(p_bottles::text)>8000
  or coalesce(p_crate_code,'') !~ '^[a-z0-9_-]{1,50}$'
 then raise exception 'Provide an observed lot, crate and exact bottle composition' using errcode='22023'; end if;
 payload:=jsonb_build_object('revision',p_revision,'lot',p_lot,'brewery',p_brewery,'crateCode',p_crate_code,'sets',p_set_count,'bottlesPerSet',p_bottles);
 select * into prior from private.held_return_pool_claims where business_id=p_business_id and request_id=p_request_id;
 if found then
  if prior.actor_id=actor and prior.request_payload=payload then return prior.result; end if;
  raise exception 'A different request already used this ID' using errcode='22023';
 end if;
 if exists(select from private.held_return_pool_claims where business_id=p_business_id and lot=p_lot)
 then raise exception 'This marked lot was already classified' using errcode='22023'; end if;
 select * into draft from private.depot_opening_returns where business_id=p_business_id for share;
 if not found or draft.revision is distinct from p_revision
  or draft.reference_version is distinct from (select max(version) from private.crate_reference_releases)
 then raise exception 'Review the current opening observation and reference' using errcode='40001'; end if;
 select * into saved from private.held_return_pool_sources where business_id=p_business_id;
 if found and (saved.revision is distinct from draft.revision or saved.observation is distinct from draft.counts)
 then raise exception 'Opening returns changed after sorting began; reconcile the prior lots first' using errcode='40001'; end if;
 if not(draft.counts ? p_brewery) then raise exception 'This brewery has not been counted' using errcode='22023'; end if;
 observed:=coalesce((draft.counts->p_brewery->>('complete:'||lower(p_brewery)))::bigint,0);
 select coalesce(sum(set_count),0) into taken from private.held_return_pool_claims where business_id=p_business_id and brewery=p_brewery;
 if taken+p_set_count>observed then raise exception 'More complete returns than remain in this brewery pool' using errcode='22023'; end if;
 select * into pack from private.crate_reference_types
  where version=draft.reference_version and code=p_crate_code and pockets is not null
   and (case brewery when 'International Breweries' then 'IB' when 'Guinness' then 'GN' else brewery end)=p_brewery;
 if not found then raise exception 'Exact crate is not verified for this brewery' using errcode='22023'; end if;
 if exists(select from jsonb_each(p_bottles) b where b.key !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    or jsonb_typeof(b.value)<>'number' or b.value::text !~ '^[1-9][0-9]{0,2}$')
 then raise exception 'Bottle counts must be exact catalogue IDs and whole quantities' using errcode='22023'; end if;
 if exists(select from jsonb_each(p_bottles) b
  left join private.crate_reference_drinks ref on ref.version=pack.version and ref.catalogue_id=b.key::uuid
  where ref.crate_code is distinct from pack.code or ref.setup_ready is distinct from true
    or nullif(btrim(ref.bottle_size),'') is null or nullif(btrim(ref.bottle_group),'') is null)
 then raise exception 'The exact bottles are not verified for this crate' using errcode='22023'; end if;
 select sum(b.value::text::integer),count(distinct ref.bottle_group) into total,kinds
  from jsonb_each(p_bottles) b join private.crate_reference_drinks ref on ref.version=pack.version and ref.catalogue_id=b.key::uuid;
 if total is distinct from pack.pockets::bigint or kinds<>1
 then raise exception 'The set must be full and use one verified bottle fit group' using errcode='22023'; end if;
 insert into private.held_return_pool_sources(business_id,revision,reference_version,observation)
 values(p_business_id,draft.revision,draft.reference_version,draft.counts) on conflict(business_id) do nothing;
 response:=jsonb_build_object('state','classified','businessId',p_business_id,'requestId',p_request_id,
  'remainingComplete',observed-taken-p_set_count,'lot',p_lot,'operationalPosting',false);
 insert into private.held_return_pool_claims(business_id,request_id,actor_id,lot,brewery,crate_code,set_count,bottles,request_payload,result)
 values(p_business_id,p_request_id,actor,p_lot,p_brewery,p_crate_code,p_set_count,p_bottles,payload,response);
 return response;
end;
$$;
revoke all on function public.record_held_return_pool_sort(uuid,uuid,uuid,text,text,text,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_held_return_pool_sort(uuid,uuid,uuid,text,text,text,integer,jsonb) to authenticated;
commit;
