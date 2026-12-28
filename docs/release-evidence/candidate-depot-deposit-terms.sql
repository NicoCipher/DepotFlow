-- Private rates only: no checkout, deposit collection, refund, or activation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_deposit_term_revisions (
 business_id uuid not null references private.businesses(id),
 revision bigint not null check(revision>0),
 actor_id uuid not null references auth.users(id),
 bottle_amount integer check(bottle_amount>0),
 crate_terms jsonb not null check(jsonb_typeof(crate_terms)='array'),
 created_at timestamptz not null default clock_timestamp(),
 primary key (business_id,revision)
);
alter table private.depot_deposit_term_revisions enable row level security;
revoke all on private.depot_deposit_term_revisions from public,anon,authenticated,service_role;

create function private.owner_depot_deposit_terms(p_depot uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $read$
declare saved private.depot_deposit_term_revisions%rowtype;
begin
 if not exists(select from private.business_memberships m join private.businesses b on b.id=m.business_id
   where b.id=p_depot and b.legacy_singleton is null and b.status in ('setup','active')
   and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner')
 then raise exception 'Depot terms unavailable' using errcode='42501'; end if;
 select * into saved from private.depot_deposit_term_revisions
  where business_id=p_depot order by revision desc limit 1;
 -- Report rate drift instead of invisibly applying a rate to reconfigured packaging.
 return jsonb_build_object('revision',coalesce(saved.revision,0),'bottleAmount',saved.bottle_amount,
  'crates',coalesce(saved.crate_terms,'[]'::jsonb),
  'packagingChanged',exists(select from jsonb_array_elements(coalesce(saved.crate_terms,'[]')) x
    where not exists(select from public.crate_types t where t.business_id=p_depot
      and t.id=(x->>'crateTypeId')::uuid and not t.is_legacy
      and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=x->>'physicalIdentity' )));
end $read$;

create function private.save_owner_depot_deposit_terms(
 p_depot uuid,p_expected_revision bigint,p_bottle_amount integer,p_crates jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $write$
declare
 actor uuid:=auth.uid(); current_revision bigint; normalized jsonb; row_data jsonb;
 crate_row public.crate_types%rowtype; crate_id uuid; term_count integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.legacy_singleton is null and b.status in ('setup','active')
   and m.user_id=actor and m.status='active' and m.member_kind='owner' for share of m for update of b;
 if not found then raise exception 'Depot terms unavailable' using errcode='42501'; end if;
 select coalesce(max(revision),0) into current_revision
  from private.depot_deposit_term_revisions where business_id=p_depot;
 if p_expected_revision is distinct from current_revision then
  raise exception 'Deposit rates changed. Reload the current terms.' using errcode='40001';
 end if;
 if (p_bottle_amount is not null and p_bottle_amount<=0) or jsonb_typeof(p_crates) is distinct from 'array'
 then raise exception 'Check the deposit rates' using errcode='22023'; end if;
 term_count:=jsonb_array_length(p_crates);
 if term_count>200 then raise exception 'Too many crate terms' using errcode='22023'; end if;
 normalized:='[]'::jsonb;
 for row_data in select value from jsonb_array_elements(p_crates) order by value->>'crateTypeId' loop
  if jsonb_typeof(row_data) is distinct from 'object'
   or not (row_data ?& array['crateTypeId','completeAmount','crateOnlyAmount'])
   or row_data - array['crateTypeId','completeAmount','crateOnlyAmount'] <> '{}'::jsonb
   or coalesce(row_data->>'crateTypeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or (row_data->>'completeAmount' is null and row_data->>'crateOnlyAmount' is null)
  then raise exception 'Choose an exact crate type and at least one rate' using errcode='22023'; end if;
  if exists(select from jsonb_each(row_data) p where p.key in ('completeAmount','crateOnlyAmount')
    and jsonb_typeof(p.value)<>'null' and (jsonb_typeof(p.value)<>'number' or p.value::text !~ '^[1-9][0-9]{0,9}$'))
  then raise exception 'Use positive whole naira amounts' using errcode='22023'; end if;
  if (row_data->>'completeAmount')::bigint>2147483647 or (row_data->>'crateOnlyAmount')::bigint>2147483647
  then raise exception 'Deposit amount is too large' using errcode='22023'; end if;
  crate_id:=(row_data->>'crateTypeId')::uuid;
  if normalized @> jsonb_build_array(jsonb_build_object('crateTypeId',crate_id))
  then raise exception 'Duplicate crate deposit rate' using errcode='22023'; end if;
  select * into crate_row from public.crate_types t where t.id=crate_id and t.business_id=p_depot
   and not t.is_legacy and t.pocket_count between 1 and 120 for share;
  if not found then raise exception 'Crate unavailable for this depot' using errcode='22023'; end if;
  normalized:=normalized||jsonb_build_array(row_data||jsonb_build_object('pockets',crate_row.pocket_count,
   'physicalIdentity',md5(jsonb_build_array(crate_row.pocket_count,crate_row.empty_family,crate_row.variant)::text)));
 end loop;
 insert into private.depot_deposit_term_revisions(business_id,revision,actor_id,bottle_amount,crate_terms)
 values(p_depot,current_revision+1,actor,p_bottle_amount,normalized);
 return jsonb_build_object('revision',current_revision+1,'bottleAmount',p_bottle_amount,
  'crates',normalized,'packagingChanged',false);
end $write$;
revoke all on function private.owner_depot_deposit_terms(uuid),
 private.save_owner_depot_deposit_terms(uuid,bigint,integer,jsonb) from public,anon,authenticated,service_role;

commit;
