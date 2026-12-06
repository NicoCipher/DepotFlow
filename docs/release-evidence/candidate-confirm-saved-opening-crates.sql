-- Owner confirms published crate identities against already-saved counts.
-- Never creates stock, opens sales, changes prices or enables a depot gate.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_crate_confirmations (
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 confirmation_revision uuid not null references private.depot_opening_count_corrections(revision),
 reference_version integer not null,
 crate_code text not null,
 pockets integer not null,
 actor_id uuid not null references auth.users(id),
 confirmed_at timestamptz not null default clock_timestamp(),
 primary key (business_id,catalogue_id),
 foreign key(reference_version,crate_code) references private.crate_reference_types(version,code)
);
alter table private.depot_opening_crate_confirmations enable row level security;
revoke all on private.depot_opening_crate_confirmations from public,anon,authenticated,service_role;

create function public.confirm_saved_opening_crates(p_business_id uuid,p_review_token text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $confirm$
declare
 chosen jsonb; counts jsonb; options jsonb; entry jsonb; token text; new_revision uuid;
 current_release integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.member_kind='owner'
   and m.status='active' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot unavailable' using errcode='42501'; end if;
 -- Uses the same lock as count edits, drink selection and stock transfer.
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if p_review_token is not null then
   -- A new reference release must not overtake a confirmed review.
   lock table private.crate_reference_releases in share mode;
 end if;
 chosen:=public.read_depot_opening_drink_selection(p_business_id);
 counts:=public.read_depot_bulk_drink_counts(p_business_id);
 if counts is null or chosen->>'revision' is null then return null; end if;
 select max(version) into current_release from private.crate_reference_releases;
 select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]') into options
 from (
  select d.catalogue_id id,p.name,ct.version,ct.code,ct.label,ct.pockets,
    r.bottle_size as "bottleSize",r.bottle_group as "bottleGroup",r.exchange_group as "exchangeGroup",
    c->>'editRevision' revision,(c->>'fullCrates')::integer as "fullCrates",
    (c->>'looseBottles')::integer as "looseBottles"
  from private.depot_bulk_drink_counts d
  join public.product_catalogue p on p.id=d.catalogue_id
  join private.crate_reference_drinks r on r.catalogue_id=d.catalogue_id and r.version=current_release
  join private.crate_reference_types ct on (ct.version,ct.code)=(r.version,r.crate_code)
  join jsonb_array_elements(counts) c on c->>'catalogueId'=d.catalogue_id::text
  where d.business_id=p_business_id and (chosen->'ids') ? d.catalogue_id::text
   and d.count_pack_kind='crate' and d.pockets=ct.pockets and d.full_crates is not null
   and c->>'needsMappingReview'='true' and c->>'editRevision' is not null
   and r.setup_ready and nullif(btrim(r.bottle_size),'') is not null
   and nullif(btrim(r.bottle_group),'') is not null and nullif(btrim(r.exchange_group),'') is not null
  for share of r,ct
 ) candidate;
 token:=encode(sha256(convert_to(jsonb_build_array(p_business_id,auth.uid(),chosen->>'revision',options)::text,'UTF8')),'hex');
 if p_review_token is null then return jsonb_build_object('options',options,'token',token); end if;
 if p_review_token is distinct from token or jsonb_array_length(options)=0 then
   raise exception 'Saved counts or crate details changed; review again' using errcode='40001';
 end if;
 for entry in select value from jsonb_array_elements(options) loop
  -- Advance the count revision as with a correction, keeping the exact
  -- effective full/loose quantities and an audit of the prior revision.
  insert into private.depot_opening_count_corrections(business_id,catalogue_id,previous_revision,
     old_full,old_loose,new_full,new_loose,actor_id)
  values(p_business_id,(entry->>'id')::uuid,(entry->>'revision')::uuid,
     (entry->>'fullCrates')::integer,(entry->>'looseBottles')::integer,
     (entry->>'fullCrates')::integer,(entry->>'looseBottles')::integer,auth.uid())
  returning revision into new_revision;
  update private.depot_bulk_drink_counts d set count_pack_kind=null,
    reference_version=(entry->>'version')::integer,crate_code=entry->>'code'
  where d.business_id=p_business_id and d.catalogue_id=(entry->>'id')::uuid and d.count_pack_kind='crate';
  if not found then raise exception 'Saved crate count changed' using errcode='40001'; end if;
  insert into private.depot_opening_crate_confirmations
    (business_id,catalogue_id,confirmation_revision,reference_version,crate_code,pockets,actor_id)
  values(p_business_id,(entry->>'id')::uuid,new_revision,(entry->>'version')::integer,
    entry->>'code',(entry->>'pockets')::integer,auth.uid());
 end loop;
 return jsonb_build_object('confirmed',jsonb_array_length(options));
end;
$confirm$;
revoke all on function public.confirm_saved_opening_crates(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.confirm_saved_opening_crates(uuid,text) to authenticated;
commit;
