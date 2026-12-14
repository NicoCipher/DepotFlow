-- Rehearsal only. Leave the global Count gate untouched.
begin;
alter table private.packing_count_review_scope add column write_enabled boolean not null default false;

do $patch$
declare
  fn regprocedure;
  src text;
  anchor text;
  patch text;
begin
  fn:='public.count_business_empty_crates(uuid,uuid,uuid,integer,integer,date)'::regprocedure;
  src:=pg_catalog.pg_get_functiondef(fn);
  anchor:=$old$  ) or not exists(
    select 1 from private.business_crate_count_gate where enabled is true
  ) then$old$;
  patch:=$new$  ) or (not exists(
    select 1 from private.business_crate_count_gate where enabled is true
  ) and not exists(
    select 1 from private.combined_crate_count_context c join private.packing_count_review_scope s
      on (s.business_id,s.crate_type_id)=(c.business_id,c.crate_type_id)
    where c.xact=pg_catalog.pg_current_xact_id_if_assigned() and s.enabled and s.write_enabled
      and (c.business_id,c.request_id,c.actor_id,c.crate_type_id,c.business_date,c.ordinary_target,c.ordinary_expected)
       =(p_business_id,p_request_id,v_actor,p_crate_type_id,p_business_date,p_quantity,p_expected_quantity)
  )) then$new$;
  if src is null or length(src)-length(replace(src,anchor,''))<>length(anchor)
    or strpos(src,'combined_crate_count_context')=0
  then raise exception 'Unexpected ordinary Count writer'; end if;
  execute replace(src,anchor,patch);

  fn:='private.scope_legacy_operational_write()'::regprocedure;
  src:=pg_catalog.pg_get_functiondef(fn);
  anchor:=$old$    elsif tg_table_name='empty_crate_stock' and not exists (
      select 1 from private.business_crate_count_gate where enabled is true
    ) and not exists (
      select 1 from private.business_receiving_gate where enabled is true
    ) then
      raise exception 'Business empty-crate counting is not available'
        using errcode='42501';$old$;
  patch:=$new$    elsif tg_table_name='empty_crate_stock' and not exists (
      select 1 from private.business_crate_count_gate where enabled is true
    ) and not exists (
      select 1 from private.business_receiving_gate where enabled is true
    ) then
      -- Evaluate crate row fields only inside this table's branch.
      if tg_op not in ('INSERT','UPDATE') or not exists(
        select 1 from private.combined_crate_count_context c
        join private.packing_count_review_scope s on (s.business_id,s.crate_type_id)=(c.business_id,c.crate_type_id)
        where c.xact=pg_catalog.pg_current_xact_id_if_assigned() and s.enabled and s.write_enabled
          and (c.business_id,c.actor_id,c.crate_type_id,c.ordinary_target)=(new.business_id,auth.uid(),new.crate_type_id,new.quantity)
          and (tg_op='INSERT' or c.ordinary_expected=old.quantity)
      ) then
        raise exception 'Business empty-crate counting is not available'
          using errcode='42501';
      end if;$new$;
  if src is null or length(src)-length(replace(src,anchor,''))<>length(anchor)
  then raise exception 'Unexpected empty-stock write trigger'; end if;
  execute replace(src,anchor,patch);
end;
$patch$;

-- Bind one browser request to its exact reviewed crate before any stock write.
-- This is idempotent metadata only; it does not reserve or mutate stock.
create table private.registered_packing_count_intents (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null, crate_type_id uuid not null,
 review jsonb not null, registered_at timestamptz not null default pg_catalog.now(),
 primary key (business_id,request_id),
 foreign key (business_id,crate_type_id) references private.packing_count_review_scope(business_id,crate_type_id)
);
alter table private.registered_packing_count_intents enable row level security;
revoke all on private.registered_packing_count_intents from public,anon,authenticated,service_role;

-- Only packing registration reads these tombstones. They cannot close or
-- reject an ordinary Count even if an imported ordinary ID happens to match.
create table private.abandoned_unstarted_packing_counts (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null, crate_type_id uuid not null,
 abandoned_at timestamptz not null default pg_catalog.now(),
 primary key (business_id,request_id),
 foreign key (business_id,crate_type_id) references private.packing_count_review_scope(business_id,crate_type_id)
);
alter table private.abandoned_unstarted_packing_counts enable row level security;
revoke all on private.abandoned_unstarted_packing_counts from public,anon,authenticated,service_role;

-- An ordinary writer may not claim an already bound packing request.
create function private.require_registered_packing_count_context()
returns trigger language plpgsql volatile security definer set search_path='' as $context$
begin
 perform pg_catalog.pg_advisory_xact_lock(
   pg_catalog.hashtextextended(new.business_id::text||':'||new.request_id::text,0));
 if exists(select from private.registered_packing_count_intents
   where (business_id,request_id)=(new.business_id,new.request_id))
  and not exists(select from private.combined_crate_count_context c
   where c.xact=pg_catalog.pg_current_xact_id_if_assigned()
    and (c.business_id,c.request_id,c.actor_id,c.crate_type_id,c.business_date,c.ordinary_expected,c.ordinary_target)
     =(new.business_id,new.request_id,new.actor_id,new.crate_type_id,new.business_date,new.previous_quantity,new.new_quantity))
 then raise exception 'Registered physical Count requires its combined writer' using errcode='23514'; end if;
 return new;
end;
$context$;
revoke all on function private.require_registered_packing_count_context() from public,anon,authenticated,service_role;
create trigger require_registered_packing_count_context before insert on private.business_empty_crate_counts
 for each row execute function private.require_registered_packing_count_context();

create function public.owner_register_packing_count_intent(
 p_business uuid,p_request uuid,p_type uuid,p_date date,p_total integer,
 p_ordinary integer,p_ordinary_revision text,p_packing integer,p_packing_revision text
) returns boolean language plpgsql volatile security definer set search_path='' as $intent$
declare
 v_actor uuid:=auth.uid();
 v_bound private.registered_packing_count_intents%rowtype;
 v_review jsonb:=pg_catalog.jsonb_build_array(p_date,p_total,p_ordinary,p_ordinary_revision,p_packing,p_packing_revision);
begin
 if p_request is null or v_actor is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Physical Count intent unavailable' using errcode='42501'; end if;
 perform 1 from private.businesses d join private.business_memberships m on m.business_id=d.id
 join private.packing_count_review_scope s on s.business_id=d.id
 join public.crate_types t on (t.business_id,t.id)=(s.business_id,s.crate_type_id)
 where (d.id,s.crate_type_id)=(p_business,p_type) and d.legacy_singleton is null and d.status='active'
  and m.member_kind='owner' and m.status='active' and m.user_id=v_actor
  and not t.is_legacy and t.pocket_count>0 for share of d,m,s;
 if not found then raise exception 'Physical Count intent unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||':'||p_request::text,0));
 if exists(select from private.abandoned_unstarted_packing_counts
   where (business_id,request_id)=(p_business,p_request))
 then raise exception 'This physical Count was closed before it could start' using errcode='23514'; end if;
 select * into v_bound from private.registered_packing_count_intents
 where (business_id,request_id)=(p_business,p_request);
 if found then
  if (v_bound.actor_id,v_bound.crate_type_id,v_bound.review) is distinct from (v_actor,p_type,v_review) then
   raise exception 'Physical Count request belongs to another review' using errcode='23514'; end if;
  return true;
 end if;
 if not exists(select from private.packing_count_review_scope where (business_id,crate_type_id)=(p_business,p_type)
   and enabled and write_enabled) then
  raise exception 'Physical Count intent unavailable' using errcode='42501'; end if;
 if p_date is distinct from (pg_catalog.now() at time zone 'Africa/Lagos')::date
  or p_total is null or p_packing is null or p_ordinary is null
  or p_packing<0 or p_ordinary<0 or p_total<p_packing
  or p_ordinary_revision is null or p_packing_revision is null
  or p_ordinary_revision !~ '^(0|[1-9][0-9]{0,18})$' or p_packing_revision !~ '^(0|[1-9][0-9]{0,18})$'
  or p_ordinary_revision::numeric>9223372036854775807 or p_packing_revision::numeric>9223372036854775807
 then raise exception 'Review the physical Count again' using errcode='22023'; end if;
 if exists(select from private.business_empty_crate_counts where (business_id,request_id)=(p_business,p_request))
  or exists(select from private.business_empty_crate_count_fences where (business_id,request_id)=(p_business,p_request))
 then raise exception 'Physical Count request unavailable' using errcode='23514'; end if;
 insert into private.registered_packing_count_intents(business_id,request_id,actor_id,crate_type_id,review)
 values(p_business,p_request,v_actor,p_type,v_review);
 return true;
end;
$intent$;
revoke all on function public.owner_register_packing_count_intent(uuid,uuid,uuid,date,integer,integer,text,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_register_packing_count_intent(uuid,uuid,uuid,date,integer,integer,text,integer,text)
 to authenticated;

create function public.owner_save_registered_packing_count(
 p_business uuid,p_request uuid,p_type uuid,p_date date,p_total integer,
 p_ordinary integer,p_ordinary_revision text,p_packing integer,p_packing_revision text
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare v_receipt jsonb;
begin
 perform 1 from private.businesses d join private.business_memberships m on m.business_id=d.id
 join private.packing_count_review_scope s on s.business_id=d.id
 where (d.id,s.crate_type_id)=(p_business,p_type) and d.legacy_singleton is null and d.status='active'
  and m.member_kind='owner' and m.status='active' and m.user_id=auth.uid()
  and s.enabled and s.write_enabled for share of d,m,s;
 if not found then raise exception 'Physical Count writes unavailable' using errcode='42501'; end if;
 if p_date is distinct from (now() at time zone 'Africa/Lagos')::date
  or p_ordinary_revision is null or p_packing_revision is null
  or p_ordinary_revision !~ '^(0|[1-9][0-9]{0,18})$'
  or p_packing_revision !~ '^(0|[1-9][0-9]{0,18})$'
 then raise exception 'Review the physical Count again' using errcode='22023'; end if;
 -- This is the same request lock used by the combined and ordinary writers.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||':'||p_request::text,0));
 if not exists(select from private.registered_packing_count_intents
   where (business_id,request_id,actor_id,crate_type_id,review)=(p_business,p_request,auth.uid(),p_type,
     pg_catalog.jsonb_build_array(p_date,p_total,p_ordinary,p_ordinary_revision,p_packing,p_packing_revision)))
 then raise exception 'Register this physical Count review before saving' using errcode='23514'; end if;
 if exists(select from private.business_empty_crate_count_fences where (business_id,request_id)=(p_business,p_request))
 then raise exception 'This physical Count was closed and cannot be saved' using errcode='23514'; end if;
 perform private.count_physical_crates_with_packing(p_business,p_request,p_type,p_date,p_total,
  p_ordinary,p_ordinary_revision::bigint,p_packing,p_packing_revision::bigint);
 v_receipt:=public.check_business_empty_crate_count(p_business,p_request);
 if v_receipt->>'status' is distinct from 'recorded'
  or (v_receipt->>'crateTypeId',v_receipt->>'businessDate',v_receipt->>'totalPhysical',v_receipt->>'reservedPacking')
   is distinct from (p_type::text,p_date::text,p_total::text,p_packing::text)
 then raise exception 'Physical Count receipt unavailable' using errcode='40001'; end if;
 return v_receipt;
end;
$save$;
revoke all on function public.owner_save_registered_packing_count(uuid,uuid,uuid,date,integer,integer,text,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_save_registered_packing_count(uuid,uuid,uuid,date,integer,integer,text,integer,text) to authenticated;
-- Availability contains no stock, name or date and is distinct from preview.
-- A paused registered owner can reach recovery without exposing any count.
create function public.owner_registered_packing_count_access(p_business uuid,p_type uuid)
returns text language plpgsql stable security definer set search_path='' as $access$
declare v_mode text;
begin
 select case when not s.enabled then 'paused' when s.write_enabled then 'write' else 'read' end
 into strict v_mode
 from private.packing_count_review_scope s
 join private.businesses d on d.id=s.business_id and d.legacy_singleton is null and d.status='active'
 join private.business_memberships m on m.business_id=d.id and m.user_id=auth.uid()
   and m.member_kind='owner' and m.status='active'
 join public.crate_types t on (t.business_id,t.id)=(s.business_id,s.crate_type_id)
   and not t.is_legacy and t.pocket_count>0
 where (s.business_id,s.crate_type_id)=(p_business,p_type);
 return v_mode;
exception when no_data_found or too_many_rows then
 raise exception 'Physical Count access unavailable' using errcode='42501';
end;
$access$;
revoke all on function public.owner_registered_packing_count_access(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_registered_packing_count_access(uuid,uuid) to authenticated;
-- This path cannot fence an arbitrary ordinary or unregistered request.
create function public.owner_close_registered_packing_count(p_business uuid,p_type uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $close$
declare v_receipt jsonb;
begin
 if p_request is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 perform 1 from private.businesses d join private.business_memberships m on m.business_id=d.id
 join private.packing_count_review_scope s on s.business_id=d.id
 join public.crate_types t on (t.business_id,t.id)=(s.business_id,s.crate_type_id)
 where (d.id,s.crate_type_id)=(p_business,p_type) and d.legacy_singleton is null and d.status='active'
  and m.member_kind='owner' and m.status='active' and m.user_id=auth.uid()
  and not t.is_legacy and t.pocket_count>0 for share of d,m,s;
 if not found then raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||':'||p_request::text,0));
 if not exists(select from private.registered_packing_count_intents
   where (business_id,request_id,actor_id,crate_type_id)=(p_business,p_request,auth.uid(),p_type))
 then raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 v_receipt:=public.close_business_empty_crate_count(p_business,p_request);
 if v_receipt->>'status'='recorded' then
  v_receipt:=public.check_business_empty_crate_count(p_business,p_request);
  if (v_receipt->>'status',v_receipt->>'crateTypeId') is distinct from ('recorded',p_type::text)
   or v_receipt->>'reservedPacking' is null or v_receipt->>'totalPhysical' is null
  then raise exception 'Physical Count receipt unavailable' using errcode='40001'; end if;
 elsif v_receipt->>'status' is distinct from 'closed' then
  raise exception 'Physical Count receipt unavailable' using errcode='40001';
 end if;
 return v_receipt;
end;
$close$;
revoke all on function public.owner_close_registered_packing_count(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_close_registered_packing_count(uuid,uuid,uuid) to authenticated;
-- Explicit recovery for a request held on the phone that never registered.
-- The shared request lock decides registration vs abandonment; this function
-- never calls ordinary Close or writes to the ordinary Count fence or ledger.
create function public.owner_abandon_unstarted_packing_count(p_business uuid,p_type uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $abandon$
declare
 v_actor uuid:=auth.uid();
 v_prior private.abandoned_unstarted_packing_counts%rowtype;
begin
 if p_request is null or v_actor is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 perform 1 from private.businesses d join private.business_memberships m on m.business_id=d.id
 join private.packing_count_review_scope s on s.business_id=d.id
 join public.crate_types t on (t.business_id,t.id)=(s.business_id,s.crate_type_id)
 where (d.id,s.crate_type_id)=(p_business,p_type) and d.legacy_singleton is null and d.status='active'
  and m.member_kind='owner' and m.status='active' and m.user_id=v_actor
  and not t.is_legacy and t.pocket_count>0 for share of d,m,s;
 if not found then raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||':'||p_request::text,0));
 select * into v_prior from private.abandoned_unstarted_packing_counts
 where (business_id,request_id)=(p_business,p_request);
 if found then
  if (v_prior.actor_id,v_prior.crate_type_id) is distinct from (v_actor,p_type) then
   raise exception 'Physical Count status unavailable' using errcode='42501'; end if;
 else
  if exists(select from private.registered_packing_count_intents where (business_id,request_id)=(p_business,p_request))
   or exists(select from private.business_empty_crate_counts where (business_id,request_id)=(p_business,p_request))
   or exists(select from private.business_empty_crate_count_fences where (business_id,request_id)=(p_business,p_request))
  then raise exception 'This Count already has a record. Check it again.' using errcode='40001'; end if;
  insert into private.abandoned_unstarted_packing_counts(business_id,request_id,actor_id,crate_type_id)
  values (p_business,p_request,v_actor,p_type);
 end if;
 return pg_catalog.jsonb_build_object('status','closed','businessId',p_business,'requestId',p_request);
end;
$abandon$;
revoke all on function public.owner_abandon_unstarted_packing_count(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_abandon_unstarted_packing_count(uuid,uuid,uuid) to authenticated;
commit;
