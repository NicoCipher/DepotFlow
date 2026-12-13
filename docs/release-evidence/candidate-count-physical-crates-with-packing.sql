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
-- Exact, transaction-bound authority for the nested ordinary writer.
create table private.combined_crate_count_context (
 xact xid8 not null, business_id uuid not null, request_id uuid not null,
 actor_id uuid not null, crate_type_id uuid not null, business_date date not null,
 ordinary_target integer not null, ordinary_expected integer not null,
 primary key(xact,business_id,request_id)
);
alter table private.combined_crate_count_context enable row level security;
revoke all on private.combined_crate_count_context from public,anon,authenticated,service_role;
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
 insert into private.combined_crate_count_context
 values(pg_catalog.pg_current_xact_id(),p_depot,p_request,v_actor,p_type,p_date,p_total-v_packing,v_ordinary);
 v_receipt:=public.count_business_empty_crates(p_depot,p_request,p_type,p_total-v_packing,v_ordinary,p_date)
   || jsonb_build_object('totalPhysical',p_total,'reservedPacking',v_packing);
 delete from private.combined_crate_count_context
  where xact=pg_catalog.pg_current_xact_id() and business_id=p_depot and request_id=p_request;
 insert into private.combined_physical_crate_counts values(p_depot,p_request,v_actor,v_review,v_receipt);
 return v_receipt;
end;
$count$;
revoke all on function private.count_physical_crates_with_packing(uuid,uuid,uuid,date,integer,integer,bigint,integer,bigint)
 from public,anon,authenticated,service_role;
-- The existing writer already checks the receipt, then takes the crate lock
-- and reads ordinary stock. A prior successful request still replays.
do $extend_count_writer$
declare
 f constant regprocedure:='public.count_business_empty_crates(uuid,uuid,uuid,integer,integer,date)'::regprocedure;
 src text:=pg_catalog.pg_get_functiondef(f);
 anchor constant text:='  v_previous:=coalesce(v_previous,0);';
 guard constant text:=$guard$
  perform 1 from private.packing_bare_crate_stock p
   where p.business_id=p_business_id and p.crate_type_id=p_crate_type_id for update;
  if found and not exists (
   select from private.combined_crate_count_context c
    where c.xact=pg_catalog.pg_current_xact_id()
     and (c.business_id,c.request_id,c.actor_id,c.crate_type_id,c.business_date,
          c.ordinary_target,c.ordinary_expected)
         =(p_business_id,p_request_id,v_actor,p_crate_type_id,p_business_date,
           p_quantity,p_expected_quantity)
  ) then
   raise exception 'Review the combined physical crate count' using errcode='40001';
  end if;

$guard$;
begin
 if src is null or (pg_catalog.length(src)
  -pg_catalog.length(pg_catalog.replace(src,anchor,'')))<>pg_catalog.length(anchor)
  or pg_catalog.strpos(src,'NEVER-COUNTED check')=0
  or pg_catalog.strpos(src,'combined_crate_count_context')<>0
 then raise exception 'Unexpected count writer; combined guard not installed'; end if;
 execute pg_catalog.replace(src,anchor,guard||anchor);
end;
$extend_count_writer$;

-- Use only after a caller has authorized the original owner/request.
-- Preserve #403's dated ordinary receipt; add saved packing fields, not a
-- fresh stock read. No public RPC or role grant is introduced here.
create function private.project_recorded_crate_count(p_event private.business_empty_crate_counts)
returns jsonb language sql stable set search_path='' as $project$
 select pg_catalog.jsonb_build_object('status','recorded',
  'requestId',p_event.request_id,'businessId',p_event.business_id,
  'crateTypeId',p_event.crate_type_id,'previous',p_event.previous_quantity,
  'quantity',p_event.new_quantity,'businessDate',p_event.business_date)
  || coalesce((
   select pg_catalog.jsonb_build_object(
    'totalPhysical',x.receipt->'totalPhysical','reservedPacking',x.receipt->'reservedPacking')
   from private.combined_physical_crate_counts x
   where (x.business_id,x.request_id,x.actor_id)=(p_event.business_id,p_event.request_id,p_event.actor_id)
  ),'{}'::jsonb);
$project$;
revoke all on function private.project_recorded_crate_count(private.business_empty_crate_counts)
 from public,anon,authenticated,service_role;
commit;
