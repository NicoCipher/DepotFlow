-- Private candidate only. Nothing is enrolled by installation.
begin;
create table private.packing_checkout_gate (
 business_id uuid primary key references private.businesses(id),
 enabled boolean not null default false
);
alter table private.packing_checkout_gate enable row level security;
revoke all on private.packing_checkout_gate from public,anon,authenticated,service_role;

-- A depot's returnable empties and setup totals are not packing stock.
-- Return only rows previously reconciled as verified, unpaired crates.
create function private.packing_checkout_options(p_business uuid)
returns jsonb language plpgsql stable set search_path='' as $options$
declare
 v_actor uuid:=auth.uid();
 v_options jsonb;
begin
 if not exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business and b.legacy_singleton is null and b.status='active'
  and m.user_id=v_actor and m.status='active' and m.member_kind='owner')
 then raise exception 'Packing is unavailable' using errcode='42501'; end if;
 if not public.can_use_exact_depot_checkout(p_business)
  or not exists(select 1 from private.packing_checkout_gate where business_id=p_business and enabled)
 then return '[]'::jsonb; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'label',t.name,'available',s.quantity) order by t.name,t.id),'[]'::jsonb)
 into v_options
 from private.packing_bare_crate_stock s
 join public.crate_types t on t.business_id=s.business_id and t.id=s.crate_type_id
 where s.business_id=p_business and s.quantity>0 and not t.is_legacy and t.pocket_count>0;
 return v_options;
end
$options$;
revoke all on function private.packing_checkout_options(uuid) from public,anon,authenticated,service_role;
commit;
