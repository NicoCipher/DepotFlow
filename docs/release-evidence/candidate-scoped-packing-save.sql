-- Candidate only. The server entry must use these scoped wrappers, never
-- fall back to ordinary checkout if a packing request is unavailable.
begin;
create function private.lock_packing_checkout_scope(p_business uuid)
returns void language plpgsql volatile set search_path='' as $scope$
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business and b.legacy_singleton is null and b.status='active'
  and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Packing checkout unavailable' using errcode='42501'; end if;
 perform 1 from private.packing_checkout_gate where business_id=p_business and enabled for share;
 if not found or not public.can_use_exact_depot_checkout(p_business)
 then raise exception 'Packing checkout unavailable. Check the sale before trying again.' using errcode='42501'; end if;
end
$scope$;
revoke all on function private.lock_packing_checkout_scope(uuid) from public,anon,authenticated,service_role;

create function private.save_scoped_no_deposit_packing(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_packing jsonb,
 p_empties_revision bigint default null,p_empties_received integer default null,p_empties_method text default null,
 p_tenders jsonb default null,p_opening_balance integer default null,p_paid_old integer default null,p_old_method text default null
) returns jsonb language plpgsql volatile set search_path='' as $save$
begin
 -- The packing lock protects this entire sale, including its stock writes.
 -- After a pause, callers must use the separate receipt lookup.
 perform private.lock_packing_checkout_scope(p_business);
 return private.save_named_sale_with_no_deposit_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
  p_lines,p_returned_crates,p_returned_bottles,p_packing,
  p_empties_revision,p_empties_received,p_empties_method,p_tenders,p_opening_balance,p_paid_old,p_old_method);
end
$save$;
revoke all on function private.save_scoped_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb,integer,integer,text)
 from public,anon,authenticated,service_role;

create function private.save_scoped_paid_packing(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_packing jsonb,
 p_revision bigint,p_received integer,p_deposit_method text,
 p_empties_revision bigint default null,p_empties_received integer default null,
 p_empties_method text default null,p_tenders jsonb default null,
 p_opening_balance integer default null,p_paid_old integer default null,p_old_method text default null
) returns jsonb language plpgsql volatile set search_path='' as $save$
begin
 perform private.lock_packing_checkout_scope(p_business);
 return private.save_named_sale_with_paid_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
  p_lines,p_returned_crates,p_returned_bottles,p_packing,p_revision,p_received,p_deposit_method,
  p_empties_revision,p_empties_received,p_empties_method,p_tenders,p_opening_balance,p_paid_old,p_old_method);
end
$save$;
revoke all on function private.save_scoped_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)
 from public,anon,authenticated,service_role;
commit;
