-- Review candidate only. Exact immutable owner receipt, never an attempt.
begin;
set local lock_timeout='200ms';
set local statement_timeout='5s';
create function public.owner_purchase_receipt(p_business_id uuid,p_request_id uuid)
returns jsonb
language plpgsql stable security definer set search_path='' as $read$
declare
 v_actor uuid:=auth.uid();
 d uuid;
begin
 if p_request_id is null then raise exception 'Purchase reference required' using errcode='22023'; end if;
 if v_actor is null or (p_business_id is null and not private.verified_legacy_owner_read())
 then raise exception 'Purchase receipt is not available' using errcode='42501'; end if;
 -- Match owner_purchase_records entitlement without its FOR SHARE lock:
 -- this single MVCC statement never creates, resumes or locks an attempt.
 select b.id into d from private.businesses b join private.business_memberships m on m.business_id=b.id
 where b.status='active' and m.user_id=v_actor and m.status='active' and m.member_kind='owner'
   and ((p_business_id is null and b.legacy_singleton is true)
     or (b.id=p_business_id and b.legacy_singleton is null));
 if d is null then raise exception 'Purchase receipt is not available' using errcode='42501'; end if;
 return (select jsonb_build_object('receipt',r.receipt,'createdAt',r.created_at)
  from private.stock_deliveries r where (r.business_id,r.request_id)=(d,p_request_id));
end;
$read$;
revoke all on function public.owner_purchase_receipt(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_purchase_receipt(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
