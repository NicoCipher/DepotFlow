-- Staged only. Apply after candidate-depot-deposit-terms.sql.
-- Exposes a narrow owner settings surface; does not change any checkout or sales gate.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_depot_deposit_price_settings(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $settings$
declare saved jsonb;
begin
 saved:=private.owner_depot_deposit_terms(p_business_id);
 return saved||jsonb_build_object('availableCrates',coalesce((
  select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'pockets',t.pocket_count,
    'family',t.empty_family,'physicalIdentity',md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text))
    order by t.name,t.pocket_count,t.id)
  from public.crate_types t where t.business_id=p_business_id and not t.is_legacy
    and t.pocket_count between 1 and 120
 ),'[]'::jsonb));
end $settings$;

create function public.save_depot_deposit_price_setting(
 p_business_id uuid,p_expected_revision bigint,p_kind text,p_crate_type_id uuid,
 p_physical_identity text,p_full_crate_amount integer,p_crate_only_amount integer,p_bottle_amount integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare saved jsonb; updated_crates jsonb; bottle_rate integer; fingerprint text; pocket_count integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status in ('setup','active')
  and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
  for share of m for update of b;
 if not found then raise exception 'Deposit prices unavailable' using errcode='42501'; end if;

 saved:=private.owner_depot_deposit_terms(p_business_id);
 if p_expected_revision is distinct from (saved->>'revision')::bigint then
   raise exception 'Deposit prices changed' using errcode='40001';
 end if;
 if ((p_full_crate_amount is not null and p_full_crate_amount<=0) or
     (p_crate_only_amount is not null and p_crate_only_amount<=0) or
     (p_bottle_amount is not null and p_bottle_amount<=0)) then
   raise exception 'Use positive whole naira amounts' using errcode='22023';
 end if;
 if p_kind='bottle' and p_crate_type_id is null and p_physical_identity is null
   and p_full_crate_amount is null and p_crate_only_amount is null then
   bottle_rate:=p_bottle_amount;
 elsif p_kind='crate' and p_crate_type_id is not null and p_physical_identity is not null
   and p_bottle_amount is null then
   bottle_rate:=(saved->>'bottleAmount')::integer;
 else raise exception 'Choose one deposit price setting' using errcode='22023'; end if;

 -- Validate and lock just the selected exact identity. Every other term is
 -- carried forward byte-for-byte, including stale fingerprints. The checkout
 -- reader will still reject a stale configuration until each is reviewed.
 if p_kind='crate' then
  select md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text),t.pocket_count into fingerprint,pocket_count
  from public.crate_types t where t.business_id=p_business_id and t.id=p_crate_type_id
    and not t.is_legacy and t.pocket_count between 1 and 120 for share;
  if not found then raise exception 'Crate unavailable for this depot' using errcode='22023'; end if;
  if p_physical_identity is distinct from fingerprint then
    raise exception 'Packaging changed' using errcode='55000';
  end if;
 end if;

 select coalesce(jsonb_agg(x order by x->>'crateTypeId'),'[]'::jsonb)
 into updated_crates from jsonb_array_elements(saved->'crates') x
  where (x->>'crateTypeId')::uuid is distinct from p_crate_type_id;
 if p_kind='crate' and (p_full_crate_amount is not null or p_crate_only_amount is not null) then
  updated_crates:=updated_crates||jsonb_build_array(jsonb_build_object('crateTypeId',p_crate_type_id,
    'completeAmount',p_full_crate_amount,'crateOnlyAmount',p_crate_only_amount,
    'pockets',pocket_count,'physicalIdentity',fingerprint));
 end if;
 if jsonb_array_length(updated_crates)>200 then raise exception 'Too many crate prices' using errcode='22023'; end if;
 select coalesce(jsonb_agg(x order by x->>'crateTypeId'),'[]'::jsonb)
  into updated_crates from jsonb_array_elements(updated_crates) x;
 if updated_crates=saved->'crates' and bottle_rate is not distinct from (saved->>'bottleAmount')::integer
 then return saved; end if;
 insert into private.depot_deposit_term_revisions(business_id,revision,actor_id,bottle_amount,crate_terms)
 values(p_business_id,p_expected_revision+1,auth.uid(),bottle_rate,updated_crates);
 return private.owner_depot_deposit_terms(p_business_id);
end $save$;

revoke all on function public.owner_depot_deposit_price_settings(uuid),
 public.save_depot_deposit_price_setting(uuid,bigint,text,uuid,text,integer,integer,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_depot_deposit_price_settings(uuid),
 public.save_depot_deposit_price_setting(uuid,bigint,text,uuid,text,integer,integer,integer)
 to authenticated;
commit;
