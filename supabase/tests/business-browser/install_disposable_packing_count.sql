-- Signed browser fixture only. Never install through production migrations.
-- Depends on the pinned #403 check/close, #398 composition, and the existing
-- disposable packing actor gate. The harness alone can prepare stock.
begin;

create function public.disposable_packing_count_review(p_depot uuid,p_type uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
declare v_review jsonb;
begin
 perform private.assert_disposable_packing_actor(p_depot);
 select jsonb_build_object(
   'businessId',o.business_id,'crateTypeId',o.crate_type_id,'ordinary',o.quantity,
   'packing',p.quantity,'ordinaryRevision',o.packing_count_revision::text,
   'packingRevision',p.packing_count_revision::text,'businessDate',(now() at time zone 'Africa/Lagos')::date)
 into strict v_review
 from public.empty_crate_stock o
 join private.packing_bare_crate_stock p
   on (p.business_id,p.crate_type_id)=(o.business_id,o.crate_type_id)
 join private.businesses d on d.id=o.business_id
 join private.business_memberships m on m.business_id=d.id
 where o.business_id=p_depot and o.crate_type_id=p_type and d.status='active'
 and d.legacy_singleton is null and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active';
 return v_review;
exception when no_data_found or too_many_rows then
 raise exception 'Disposable packing count is unavailable' using errcode='42501';
end;
$fixture$;

create function public.disposable_packing_count_save(
 p_depot uuid,p_request uuid,p_type uuid,p_date date,p_total integer,
 p_ordinary integer,p_ordinary_revision text,p_packing integer,p_packing_revision text
) returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_depot);
 if p_ordinary_revision is null or p_packing_revision is null
  or p_ordinary_revision !~ '^(0|[1-9][0-9]{0,18})$'
  or p_packing_revision !~ '^(0|[1-9][0-9]{0,18})$'
 then raise exception 'Review crate stock again' using errcode='22023'; end if;
 return private.count_physical_crates_with_packing(
  p_depot,p_request,p_type,p_date,p_total,p_ordinary,p_ordinary_revision::bigint,
  p_packing,p_packing_revision::bigint);
end;
$fixture$;

create function public.disposable_packing_count_check(p_depot uuid,p_request uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_depot);
 return public.check_business_empty_crate_count(p_depot,p_request);
end;
$fixture$;

create function public.disposable_packing_count_close(p_depot uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_depot);
 return public.close_business_empty_crate_count(p_depot,p_request);
end;
$fixture$;

revoke all on function public.disposable_packing_count_review(uuid,uuid),
 public.disposable_packing_count_save(uuid,uuid,uuid,date,integer,integer,text,integer,text),
 public.disposable_packing_count_check(uuid,uuid), public.disposable_packing_count_close(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_packing_count_review(uuid,uuid),
 public.disposable_packing_count_save(uuid,uuid,uuid,date,integer,integer,text,integer,text),
 public.disposable_packing_count_check(uuid,uuid), public.disposable_packing_count_close(uuid,uuid)
 to authenticated;
commit;
