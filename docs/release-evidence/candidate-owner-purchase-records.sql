-- Read-only purchase receipts, independent of any receiving-write gates.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
create index stock_deliveries_owner_purchase_history
  on private.stock_deliveries(business_id,received_on desc,created_at desc,request_id desc);

create function private.owner_purchase_records(
  p_business_id uuid,p_day date,p_before_day date,p_before_created timestamptz,p_before_id uuid
) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
  d uuid:=private.stock_delivery_owner_depot(p_business_id);
begin
  if d is null then raise exception 'Purchase receipts are not available' using errcode='42501'; end if;
  if num_nonnulls(p_before_day,p_before_created,p_before_id) not in (0,3)
    then raise exception 'Invalid purchase history page' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'receipt',x.receipt,'createdAt',x.created_at
  ) order by x.received_on desc,x.created_at desc,x.request_id desc)
  from (select r.receipt,r.received_on,r.created_at,r.request_id from private.stock_deliveries r
    where r.business_id=d and (p_day is null or r.received_on=p_day)
      and (p_before_id is null or (r.received_on,r.created_at,r.request_id)<(p_before_day,p_before_created,p_before_id))
    order by r.received_on desc,r.created_at desc,r.request_id desc limit 31) x),'[]'::jsonb);
end;
$fn$;
revoke all on function private.owner_purchase_records(uuid,date,date,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function private.owner_purchase_records(uuid,date,date,timestamptz,uuid) to authenticated;

create function public.owner_purchase_records(
  p_business_id uuid,p_day date default null,p_before_day date default null,
  p_before_created timestamptz default null,p_before_id uuid default null
) returns jsonb
language sql security invoker set search_path='' as $api$
 select private.owner_purchase_records(p_business_id,p_day,p_before_day,p_before_created,p_before_id);
$api$;
revoke all on function public.owner_purchase_records(uuid,date,date,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_purchase_records(uuid,date,date,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
