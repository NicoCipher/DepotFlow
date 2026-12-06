-- Candidate: let an approved and provisioned invitation unlock setup, not sales.
-- This lives outside the auto-applied migration directory.
begin;
set local lock_timeout='5s';
create function private.can_use_invited_depot_setup(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $invited$
  select exists(select 1 from private.business_invitation_requests i
    join private.businesses b on b.id=i.business_id
    join private.business_memberships m on m.business_id=b.id and m.user_id=auth.uid()
    where i.business_id=p_business_id and i.status='provisioned'
      and i.provisioned_at is not null and b.status='setup' and b.legacy_singleton is null
      and m.member_kind='owner' and m.status='active')
$invited$;
revoke all on function private.can_use_invited_depot_setup(uuid) from public,anon,authenticated,service_role;

-- Preserve every owner, release and write check except the singleton-only
-- eligibility predicate. Require exact, counted anchors; reject schema drift.
do $upgrade$
declare
 read_sig text;
 write_sig text;
 src text;
 needle constant text := 'not exists(select 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id)';
 write_needle constant text := 'perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;';
 legacy_needle constant text := 'if exists(select 1 from private.depot_bulk_drink_gate where singleton and enabled and business_id=p_business_id) then';
begin
 foreach read_sig in array array['public.read_depot_bulk_drink_counts(uuid)','public.read_depot_opening_drink_selection(uuid)']
 loop
   src:=pg_get_functiondef(read_sig::regprocedure);
   if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then raise exception 'Read eligibility drift: %',read_sig; end if;
   execute replace(src,needle,'('||needle||' and not private.can_use_invited_depot_setup(p_business_id))');
 end loop;
 foreach write_sig in array array[
  'public.save_depot_bulk_drink_counts(uuid,jsonb)',
  'public.correct_depot_bulk_drink_count(uuid,uuid,uuid,integer,integer)',
  'public.save_depot_opening_drink_selection(uuid,uuid,uuid[])',
  'public.save_opening_brewery_empties(uuid,jsonb)',
  'public.save_depot_opening_returns(uuid,integer,uuid,jsonb)',
  'public.save_depot_opening_price_drafts(uuid,uuid,jsonb)'
 ] loop
   src:=pg_get_functiondef(write_sig::regprocedure);
   if (length(src)-length(replace(src,write_needle,'')))/length(write_needle)<>1 then raise exception 'Write eligibility drift: %',write_sig; end if;
   execute replace(src,write_needle,
    replace(write_needle,'g.singleton and g.enabled and g.business_id=p_business_id',
      'g.singleton and ((g.enabled and g.business_id=p_business_id) or private.can_use_invited_depot_setup(p_business_id))'));
 end loop;
 src:=pg_get_functiondef('public.save_depot_preprice_opening(uuid,uuid,text,integer,integer)'::regprocedure);
 if (length(src)-length(replace(src,legacy_needle,'')))/length(legacy_needle)<>1 then raise exception 'Legacy setup guard drift'; end if;
 execute replace(src,legacy_needle,replace(legacy_needle,') then',') or private.can_use_invited_depot_setup(p_business_id) then'));
end;
$upgrade$;
commit;
