-- Disposable-only gate for the future operational count screen.
-- Existing opening counts and their writer grants remain unchanged.
begin;
set local statement_timeout='5s';
set local lock_timeout='1s';

create table private.empty_crate_count_screen_gate(
  business_id uuid primary key references private.businesses(id) on delete restrict,
  enabled boolean not null default false
);
alter table private.empty_crate_count_screen_gate enable row level security;
revoke all on private.empty_crate_count_screen_gate from public,anon,authenticated,service_role;

-- Apply the same selected-depot boundary to fresh counts at the existing
-- authoritative writer, not just a new screen wrapper. Existing setup
-- opening counts and exact, committed receipt replay retain their semantics.
-- This pin identifies the disposable native definition, NOT a live install.
do $scope$
declare
  writer text:=pg_get_functiondef('public.count_business_empty_crates(uuid,uuid,uuid,integer,integer,date)'::regprocedure);
  anchor constant text:='  -- Serialize with setup opening''s NEVER-COUNTED check, including zero.';
begin
  if md5(writer)<>'92b97d55d4c15609ad33ff9f6aa4576d'
    or (length(writer)-length(replace(writer,anchor,'')))/length(anchor)<>1 then
    raise exception 'Reviewed disposable crate count writer changed';
  end if;
  execute replace(writer,anchor,$active$
  if exists(select 1 from private.businesses b where b.id=p_business_id and b.status='active') then
    perform 1 from private.empty_crate_count_screen_gate
      where business_id=p_business_id and enabled is true for share;
    if not found then raise exception 'New counts are paused for this depot' using errcode='42501'; end if;
  end if;
$active$||anchor);
end $scope$;

create function public.owner_count_empty_crates_from_screen(
  p_business_id uuid,p_request_id uuid,p_crate_type_id uuid,
  p_quantity integer,p_expected_quantity integer,p_business_date date
) returns jsonb
language plpgsql security definer set search_path=''
as $screen$
declare actor uuid:=auth.uid();
begin
  if actor is null then raise exception 'Business not available' using errcode='42501'; end if;
  perform 1 from private.business_memberships m
   join private.businesses b on b.id=m.business_id
   where m.business_id=p_business_id and m.user_id=actor
     and m.member_kind='owner' and m.status='active'
     and b.legacy_singleton is null and b.status='active'
   for share of m,b;
  if not found then raise exception 'Business not available' using errcode='42501'; end if;
  perform 1 from private.empty_crate_count_screen_gate
   where business_id=p_business_id and enabled is true for share;
  if not found then raise exception 'New counts are paused for this depot' using errcode='42501'; end if;
  return public.count_business_empty_crates(p_business_id,p_request_id,p_crate_type_id,
    p_quantity,p_expected_quantity,p_business_date);
end
$screen$;
revoke all on function public.owner_count_empty_crates_from_screen(uuid,uuid,uuid,integer,integer,date)
  from public,anon,authenticated,service_role;
grant execute on function public.owner_count_empty_crates_from_screen(uuid,uuid,uuid,integer,integer,date)
  to authenticated;
rollback;
