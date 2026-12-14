-- Browser fixture only. Never include in migrations or production deploys.
-- The privileged harness must arm the exact synthetic actor separately.
begin;
create table private.disposable_packing_actor (
 actor_id uuid primary key references auth.users(id)
);
alter table private.disposable_packing_actor enable row level security;
revoke all on private.disposable_packing_actor from public,anon,authenticated,service_role;

create function private.assert_disposable_packing_actor(p_business uuid)
returns void language plpgsql stable set search_path='' as $fixture$
begin
 if p_business is distinct from 'a7300000-0000-4000-9000-000000000001'::uuid
   or not exists(select from private.disposable_packing_actor where actor_id=auth.uid())
 then raise exception 'Disposable carry-crate checkout unavailable' using errcode='42501'; end if;
end
$fixture$;
revoke all on function private.assert_disposable_packing_actor(uuid) from public,anon,authenticated,service_role;

create function public.disposable_packing_options(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.packing_checkout_options(p_business);
end
$fixture$;
create function public.disposable_packing_review(p_business uuid,p_customer uuid,p_selection jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.review_scoped_packing(p_business,p_customer,p_selection);
end
$fixture$;
create function public.disposable_packing_check(p_business uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.check_packing_checkout(p_business,p_request);
end
$fixture$;
revoke all on function public.disposable_packing_options(uuid),
 public.disposable_packing_review(uuid,uuid,jsonb), public.disposable_packing_check(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_packing_options(uuid),
 public.disposable_packing_review(uuid,uuid,jsonb), public.disposable_packing_check(uuid,uuid)
 to authenticated;
commit;
