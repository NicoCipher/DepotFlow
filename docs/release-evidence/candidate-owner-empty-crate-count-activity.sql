-- #113 / #403: proposed read-only Activity projection for active depots.
-- A row describes the ordinary stock component only. It is not total physical
-- stock, a packing reserve, or a substitute for exact-request recovery.
begin;
set local lock_timeout='200ms';
set local statement_timeout='5s';
create function public.owner_empty_crate_count_activity(
 p_business_id uuid,
 p_before_day date default null,
 p_before_at timestamptz default null,
 p_before_request uuid default null
) returns jsonb
language plpgsql stable security definer set search_path=''
as $activity$
declare v_actor uuid := auth.uid();
begin
 if v_actor is null or p_business_id is null or not exists (
  select from private.business_memberships m
  join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=v_actor
    and m.member_kind='owner' and m.status='active'
    and b.legacy_singleton is null and b.status='active'
 ) then raise exception 'Business not available' using errcode='42501'; end if;
 if num_nonnulls(p_before_day,p_before_at,p_before_request) not in (0,3)
  or (p_before_day is not null and (not isfinite(p_before_day) or not isfinite(p_before_at)))
 then raise exception 'Invalid Count Activity cursor' using errcode='22023'; end if;
 -- Never join current stock, customer history or the packing ledger. The
 -- saved date and ordinary variance come exclusively from the original row.
 return (
  with bounded as materialized (
   select e.business_date,e.created_at,e.request_id,e.crate_type_id,e.previous_quantity,e.new_quantity
   from private.business_empty_crate_counts e
   where e.business_id=p_business_id and e.actor_id=v_actor
     -- Opening counts use this same ledger but also carry an immutable
     -- same-depot/request crate-opening marker from their write transaction.
     and not exists (
       select 1 from private.business_physical_opening_lines opening
       where opening.business_id=e.business_id and opening.request_id=e.request_id and opening.kind='crate'
     )
     and (p_before_day is null or
          (e.business_date,e.created_at,e.request_id)<(p_before_day,p_before_at,p_before_request))
   order by e.business_date desc,e.created_at desc,e.request_id desc
   limit 21
  ), page as materialized (
   select * from bounded order by business_date desc,created_at desc,request_id desc limit 20
  )
  select jsonb_build_object(
   'events',coalesce((select jsonb_agg(jsonb_build_object(
     'kind','ordinary_crate_count','requestId',request_id,'crateTypeId',crate_type_id,
     'businessDate',business_date,'recordedAt',created_at,'previous',previous_quantity,'quantity',new_quantity,
     'difference',new_quantity-previous_quantity
    ) order by business_date desc,created_at desc,request_id desc) from page),'[]'::jsonb),
   'next',case when (select count(*) from bounded)=21 then
     (select jsonb_build_object('businessDate',business_date,'recordedAt',created_at,'requestId',request_id)
       from page order by business_date,created_at,request_id limit 1)
    else null end
  )
 );
end;
$activity$;
revoke all on function public.owner_empty_crate_count_activity(uuid,date,timestamptz,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_empty_crate_count_activity(uuid,date,timestamptz,uuid) to authenticated;
commit;
