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
commit;
