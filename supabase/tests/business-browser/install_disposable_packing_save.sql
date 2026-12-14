-- Opt-in synthetic fixture only, never a production migration or permission.
begin;
create function public.disposable_save_no_deposit_packing(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,
 p_paid numeric,p_method text,p_lines jsonb,p_returned_crates jsonb,
 p_returned_bottles jsonb,p_selection jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.save_scoped_no_deposit_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
   p_lines,p_returned_crates,p_returned_bottles,p_selection);
end
$fixture$;
revoke all on function public.disposable_save_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_save_no_deposit_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb)
 to authenticated;
create function public.disposable_save_paid_packing(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_selection jsonb,
 p_revision bigint,p_received integer,p_deposit_method text,p_tenders jsonb default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.save_scoped_paid_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
  p_lines,p_returned_crates,p_returned_bottles,p_selection,p_revision,p_received,p_deposit_method,p_tenders=>p_tenders);
end
$fixture$;
revoke all on function public.disposable_save_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_save_paid_packing(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb)
 to authenticated;

-- Signed disposable owner actions for the existing customer return flow.
create function public.disposable_preview_packing_return(p_business uuid,p_customer uuid,p_sale uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.preview_owner_packing_return(p_business,p_customer,p_sale);
end
$fixture$;
create function public.disposable_record_packing_return(
 p_business uuid,p_request uuid,p_sale uuid,p_customer uuid,p_type uuid,p_qty integer,p_reviewed integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.record_owner_packing_return(p_business,p_request,p_sale,p_customer,p_type,p_qty,p_reviewed);
end
$fixture$;
create function public.disposable_record_packing_refund(
 p_business uuid,p_customer uuid,p_return uuid,p_request uuid,p_amount integer,p_method text,p_ref text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.record_packing_refund_paid(p_business,p_customer,p_return,p_request,p_amount,p_method,p_ref);
end
$fixture$;
revoke all on function public.disposable_preview_packing_return(uuid,uuid,uuid),
 public.disposable_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.disposable_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_preview_packing_return(uuid,uuid,uuid),
 public.disposable_record_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer),
 public.disposable_record_packing_refund(uuid,uuid,uuid,uuid,integer,text,text)
 to authenticated;
create function public.disposable_preview_packing_refunds(p_business uuid,p_customer uuid,p_sale uuid)
 returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 return private.preview_owner_packing_refunds(p_business,p_customer,p_sale);
end;
$fixture$;
revoke all on function public.disposable_preview_packing_refunds(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_preview_packing_refunds(uuid,uuid,uuid) to authenticated;
create function public.disposable_owner_packing_account(p_business uuid,p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fixture$
begin
 perform private.assert_disposable_packing_actor(p_business);
 if not exists(select from private.business_memberships m join private.businesses d on d.id=m.business_id
   join public.customers c on c.business_id=d.id and c.id=p_customer
   where d.id=p_business and d.status='active' and d.legacy_singleton is null
     and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active')
 then raise exception 'Packing account unavailable' using errcode='42501'; end if;
 return private.packing_crates_for_account(p_business,p_customer);
end
$fixture$;
revoke all on function public.disposable_owner_packing_account(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.disposable_owner_packing_account(uuid,uuid) to authenticated;
commit;
