-- Draft-only combined Count preview; no normal Count writer or enrollment.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create table private.packing_count_review_scope (
 business_id uuid not null references private.businesses(id),
 crate_type_id uuid not null references public.crate_types(id),
 enabled boolean not null default false,
 primary key (business_id,crate_type_id)
);
alter table private.packing_count_review_scope enable row level security;
revoke all on private.packing_count_review_scope from public,anon,authenticated,service_role;

create function public.owner_review_registered_packing_count(p_business uuid,p_type uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $review$
declare
 v_result jsonb;
begin
 if p_business is null or p_type is null then
  raise exception 'Physical count review unavailable' using errcode='42501';
 end if;
 -- One statement gives the ordinary and packing balances one snapshot.
 -- Missing or unverified stock never means zero; do not compose from totals.
 select pg_catalog.jsonb_build_object(
   'businessId',o.business_id,'crateTypeId',o.crate_type_id,'crateName',t.name,
   'ordinary',o.quantity,'packing',p.quantity,
   'ordinaryRevision',o.packing_count_revision::text,'packingRevision',p.packing_count_revision::text,
   'businessDate',(now() at time zone 'Africa/Lagos')::date)
 into strict v_result
 from private.packing_count_review_scope s
 join private.businesses d on d.id=s.business_id and d.legacy_singleton is null and d.status='active'
 join private.business_memberships m on m.business_id=d.id
 join public.crate_types t on (t.business_id,t.id)=(s.business_id,s.crate_type_id)
 join public.empty_crate_stock o on (o.business_id,o.crate_type_id)=(t.business_id,t.id)
 join private.packing_bare_crate_stock p on (p.business_id,p.crate_type_id)=(t.business_id,t.id)
 where (s.business_id,s.crate_type_id)=(p_business,p_type) and s.enabled
  and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active'
  and not t.is_legacy and t.pocket_count>0
  and o.quantity>=0 and p.quantity>=0 and o.quantity::bigint+p.quantity::bigint<=2147483647;
 return v_result;
exception when no_data_found or too_many_rows then
 raise exception 'Physical count review unavailable' using errcode='42501';
end;
$review$;
revoke all on function public.owner_review_registered_packing_count(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_review_registered_packing_count(uuid,uuid) to authenticated;
commit;
