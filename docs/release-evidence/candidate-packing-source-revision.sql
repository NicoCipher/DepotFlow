-- Candidate only. Rehearse stock revision against all typed-stock writers.
-- No public API, no real stock movement, no automatic reclassification.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table public.empty_crate_stock add column packing_count_revision bigint not null default 0;
create sequence private.packing_count_revision;
revoke all on sequence private.packing_count_revision from public,anon,authenticated,service_role;
create function private.bump_packing_count_revision()
returns trigger language plpgsql security definer set search_path='' as $revision$
begin
 new.packing_count_revision:=pg_catalog.nextval('private.packing_count_revision'::regclass);
 return new;
end;
$revision$;
revoke all on function private.bump_packing_count_revision() from public,anon,authenticated,service_role;
create trigger bump_packing_count_revision before insert or update on public.empty_crate_stock
 for each row execute function private.bump_packing_count_revision();

create table private.packing_source_review_revision (
 business_id uuid not null, review_id uuid not null, actor_id uuid not null references auth.users(id),
 reviewed_revision bigint not null check(reviewed_revision>=0), primary key(business_id,review_id),
 foreign key(business_id,review_id) references private.packing_crate_reclassifications(business_id,review_id)
);
alter table private.packing_source_review_revision enable row level security;
revoke all on private.packing_source_review_revision from public,anon,authenticated,service_role;

create function private.reclassify_reviewed_packing_bare_crates(
 p_business uuid,p_review uuid,p_type uuid,p_count integer,p_bare integer,p_revision bigint
) returns private.packing_crate_reclassifications language plpgsql volatile set search_path='' as $save$
declare
 v_actor uuid:=auth.uid();
 v_prior private.packing_source_review_revision;
 v_count integer;
 v_revision bigint;
 v_transfer private.packing_crate_reclassifications;
begin
 perform 1 from private.business_memberships m join private.businesses d on d.id=m.business_id
 where d.id=p_business and d.legacy_singleton is null and d.status='active'
   and m.user_id=v_actor and m.member_kind='owner' and m.status='active' for share of m,d;
 if not found then raise exception 'Packing review unavailable' using errcode='42501'; end if;
 if p_review is null or p_type is null or p_count is null or p_bare is null or p_revision is null
   or p_bare<1 or p_count<p_bare or p_revision<0
 then raise exception 'Check the reviewed packing stock' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('packing-reclassify:'||p_business::text||':'||p_review::text,0));
 select * into v_prior from private.packing_source_review_revision where business_id=p_business and review_id=p_review;
 if found then
  if (v_prior.actor_id,v_prior.reviewed_revision) is distinct from (v_actor,p_revision)
  then raise exception 'Saved review differs' using errcode='40001'; end if;
  return private.reclassify_packing_bare_crates(p_business,p_review,p_type,p_count,p_bare);
 end if;
 if exists(select from private.packing_crate_reclassifications where business_id=p_business and review_id=p_review)
 then raise exception 'Existing review has no verified revision' using errcode='40001'; end if;
 begin
  select quantity,packing_count_revision into strict v_count,v_revision from public.empty_crate_stock
   where business_id=p_business and crate_type_id=p_type for update;
 exception when no_data_found or too_many_rows then
  raise exception 'Exact reviewed stock is unavailable' using errcode='40001';
 end;
 if (v_count,v_revision) is distinct from (p_count,p_revision)
 then raise exception 'Exact stock changed after this review' using errcode='40001'; end if;
 v_transfer:=private.reclassify_packing_bare_crates(p_business,p_review,p_type,p_count,p_bare);
 insert into private.packing_source_review_revision values(p_business,p_review,v_actor,p_revision);
 return v_transfer;
end;
$save$;
revoke all on function private.reclassify_reviewed_packing_bare_crates(uuid,uuid,uuid,integer,integer,bigint)
 from public,anon,authenticated,service_role;
commit;
