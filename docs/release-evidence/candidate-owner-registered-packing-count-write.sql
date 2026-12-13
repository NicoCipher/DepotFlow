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
commit;
