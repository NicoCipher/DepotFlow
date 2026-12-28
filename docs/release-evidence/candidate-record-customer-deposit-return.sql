-- Release candidate only; not part of hosted migrations.
begin;
create table private.customer_deposit_return_visits (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null,
 customer_id uuid not null, sale_id uuid not null, product_id uuid not null,
 reviewed_parts jsonb not null, result jsonb not null,
 recorded_at timestamptz not null default now(),
 primary key (business_id,request_id)
);
alter table private.customer_deposit_return_visits enable row level security;
revoke all on private.customer_deposit_return_visits from public,anon,authenticated,service_role;

create function public.record_customer_deposit_return(
 p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_product_id uuid,p_request_id uuid,p_parts jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $visit$
declare
 actor uuid:=auth.uid(); prior private.customer_deposit_return_visits%rowtype;
 charge private.sale_deposit_liabilities%rowtype; part jsonb; item jsonb; v_kind text;
 n integer; crates integer; bottles integer; left_crates bigint; left_bottles bigint;
 returned_crates bigint; returned_bottles bigint; qty integer; pockets integer;
 open_crates bigint:=0; open_bottles bigint:=0; refund bigint:=0; result jsonb;
begin
 if p_customer_id is null or p_sale_id is null or p_product_id is null or p_request_id is null
  or jsonb_typeof(p_parts) is distinct from 'array' then
  raise exception 'Invalid return' using errcode='22023';
 end if;
 n:=jsonb_array_length(p_parts);
 if n not between 1 and 2 then raise exception 'Invalid return' using errcode='22023'; end if;
 if n=2 and (p_parts->0->>'kind',p_parts->1->>'kind') is distinct from ('bare-crate','loose-bottle') then
  raise exception 'Check the matching pieces' using errcode='22023';
 end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
   and m.user_id=actor and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-return-visit:'||p_business_id||':'||p_request_id,0));
 select * into prior from private.customer_deposit_return_visits where business_id=p_business_id and request_id=p_request_id;
 if found then
  if (prior.actor_id,prior.customer_id,prior.sale_id,prior.product_id,prior.reviewed_parts)
   is distinct from (actor,p_customer_id,p_sale_id,p_product_id,p_parts) then
   raise exception 'Return does not match the saved request' using errcode='40001';
  end if;
  return prior.result;
 end if;

 -- All writers of this ledger take the same original sale's liability lock.
 select * into charge from private.sale_deposit_liabilities where business_id=p_business_id and sale_id=p_sale_id for update;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform 1 from public.sales where business_id=p_business_id and id=p_sale_id and customer_id=p_customer_id for share;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;

 for part in select * from jsonb_array_elements(p_parts) loop
  v_kind:=part->>'kind';
  if v_kind is null or v_kind not in ('complete-set','bare-crate','loose-bottle')
   or not coalesce((part->>'crates')~'^[0-9]{1,9}$' and (part->>'bottles')~'^[0-9]{1,9}$'
   and (part->>'expectedCrates')~'^[0-9]{1,12}$' and (part->>'expectedBottles')~'^[0-9]{1,12}$',false)
  then raise exception 'Invalid return counts' using errcode='22023'; end if;
  crates:=(part->>'crates')::integer; bottles:=(part->>'bottles')::integer;
  if crates+bottles=0 or (v_kind='bare-crate' and bottles<>0) or (v_kind='loose-bottle' and crates<>0)
  then raise exception 'Check the matching pieces' using errcode='22023'; end if;
  select count(*),jsonb_agg(x)->0 into n,item from jsonb_array_elements(charge.components) x
   where x->>'productId'=p_product_id::text and x->>'kind'=v_kind;
  if n<>1 then raise exception 'Return unavailable' using errcode='42501'; end if;
  qty:=(item->>'quantity')::integer; pockets:=(item->>'pockets')::integer;
  select coalesce(sum(i.crates),0),coalesce(sum(i.bottles),0) into returned_crates,returned_bottles
   from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=p_sale_id
    and i.product_id=p_product_id and i.kind=v_kind;
  left_crates:=(case when v_kind='loose-bottle' then 0 else qty end)-returned_crates;
  left_bottles:=(case v_kind when 'complete-set' then qty::bigint*pockets when 'loose-bottle' then qty else 0 end)-returned_bottles;
  if (left_crates,left_bottles) is distinct from ((part->>'expectedCrates')::bigint,(part->>'expectedBottles')::bigint)
   then raise exception 'The return changed. Check the updated counts.' using errcode='40001'; end if;
  if crates>left_crates or bottles>left_bottles then raise exception 'Too many pieces' using errcode='22023'; end if;
  refund:=refund+private.accept_exact_deposit_return(p_business_id,p_sale_id,gen_random_uuid(),p_product_id,v_kind,
   case v_kind when 'bare-crate' then crates when 'loose-bottle' then bottles else 0 end,
   case when crates>0 then (item->>'crateTypeId')::uuid end,crates,
   case when bottles>0 then item->>'bottleType' end,bottles);
  open_crates:=open_crates+left_crates-crates; open_bottles:=open_bottles+left_bottles-bottles;
 end loop;
 result:=jsonb_build_object('cratesStillOwed',open_crates,'bottlesStillOwed',open_bottles,'refundDue',refund);
 insert into private.customer_deposit_return_visits (business_id,request_id,actor_id,customer_id,sale_id,product_id,reviewed_parts,result)
 values(p_business_id,p_request_id,actor,p_customer_id,p_sale_id,p_product_id,p_parts,result);
 return result;
end $visit$;
revoke all on function public.record_customer_deposit_return(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_customer_deposit_return(uuid,uuid,uuid,uuid,uuid,jsonb) to authenticated;
create function public.can_record_customer_deposit_return(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $capability$
 select public.can_view_customer_deposit_returns(p_business_id);
$capability$;
revoke all on function public.can_record_customer_deposit_return(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_record_customer_deposit_return(uuid) to authenticated;
commit;
