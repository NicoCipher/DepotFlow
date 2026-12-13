-- Candidate only: one physical count, two separately tracked stock buckets.
-- The existing count writer retains the operational receipt and close fence.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table private.packing_bare_crate_stock add column packing_count_revision bigint not null default 0;
create trigger bump_packing_count_revision before insert or update on private.packing_bare_crate_stock
 for each row execute function private.bump_packing_count_revision();
create table private.combined_physical_crate_counts (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null references auth.users(id),
 review jsonb not null, receipt jsonb not null, primary key(business_id,request_id),
 foreign key(business_id,request_id) references private.business_empty_crate_counts(business_id,request_id)
);
alter table private.combined_physical_crate_counts enable row level security;
revoke all on private.combined_physical_crate_counts from public,anon,authenticated,service_role;
create function private.count_physical_crates_with_packing(
 p_depot uuid,p_request uuid,p_type uuid,p_date date,p_total integer,
 p_ordinary integer,p_ordinary_revision bigint,p_packing integer,p_packing_revision bigint
) returns jsonb language plpgsql volatile set search_path='' as $count$
declare
 v_actor uuid:=auth.uid();
 v_old private.combined_physical_crate_counts;
 v_ordinary integer;
 v_ordinary_revision bigint;
 v_packing integer;
 v_packing_revision bigint;
 v_review jsonb;
 v_receipt jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses d on d.id=m.business_id
 where d.id=p_depot and d.status='active' and d.legacy_singleton is null
   and m.user_id=v_actor and m.member_kind='owner' and m.status='active' for share of m,d;
 if not found then raise exception 'Crate count unavailable' using errcode='42501'; end if;
 if p_request is null or p_type is null or p_date is null or p_total is null or p_ordinary is null
    or p_ordinary_revision is null or p_packing is null or p_packing_revision is null
    or least(p_total,p_ordinary,p_packing,p_ordinary_revision,p_packing_revision)<0
    or p_total<p_packing then raise exception 'Review the physical crate count and reserved crates' using errcode='22023'; end if;
 v_review:=jsonb_build_array(p_type,p_date,p_total,p_ordinary,p_ordinary_revision,p_packing,p_packing_revision);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_depot::text||':'||p_request::text,0));
 select * into v_old from private.combined_physical_crate_counts where business_id=p_depot and request_id=p_request;
 if found then
  if (v_old.actor_id,v_old.review) is distinct from (v_actor,v_review)
  then raise exception 'Original physical count differs' using errcode='40001'; end if;
  return v_old.receipt;
 end if;
 if exists(select from private.business_empty_crate_counts where business_id=p_depot and request_id=p_request)
 then raise exception 'Existing count cannot be changed to a combined count' using errcode='40001'; end if;
 -- Keep the existing crate count lock order, then lock both stock rows.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('crate:'||p_depot::text||':'||p_type::text,0));
 begin
  select quantity,packing_count_revision into strict v_ordinary,v_ordinary_revision
   from public.empty_crate_stock where business_id=p_depot and crate_type_id=p_type for update;
 exception when no_data_found or too_many_rows then
  raise exception 'An exact ordinary stock row was not verified' using errcode='40001';
 end;
 select quantity,packing_count_revision into v_packing,v_packing_revision
   from private.packing_bare_crate_stock where business_id=p_depot and crate_type_id=p_type for update;
 if not found then v_packing:=0; v_packing_revision:=0; end if;
 if (v_ordinary,v_ordinary_revision,v_packing,v_packing_revision)
    is distinct from (p_ordinary,p_ordinary_revision,p_packing,p_packing_revision)
 then raise exception 'Crate stock changed. Review both counts again.' using errcode='40001'; end if;
 v_receipt:=public.count_business_empty_crates(p_depot,p_request,p_type,p_total-v_packing,v_ordinary,p_date)
   || jsonb_build_object('totalPhysical',p_total,'reservedPacking',v_packing);
 insert into private.combined_physical_crate_counts values(p_depot,p_request,v_actor,v_review,v_receipt);
 return v_receipt;
end;
$count$;
revoke all on function private.count_physical_crates_with_packing(uuid,uuid,uuid,date,integer,integer,bigint,integer,bigint)
 from public,anon,authenticated,service_role;
commit;
