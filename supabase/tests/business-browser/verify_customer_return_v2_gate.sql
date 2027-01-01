-- Scoped release candidate smoke, against disposable checkout only.
\if :{?depotflow_disposable_mixed_return_probe}
\else
  \quit 3
\endif
begin;
do $gate$
declare
  d constant uuid:='a7300000-0000-4000-9000-000000000001';
  c constant uuid:='a7300000-0000-4000-9000-000000000051';
  other constant uuid:='a7300000-0000-4000-9000-000000000002';
  crate constant uuid:='e2258000-0000-4000-9000-000000000112';
  own uuid; foreign_owner uuid; req uuid:=gen_random_uuid(); blocked uuid:=gen_random_uuid(); kind text;
  dt date:=(now() at time zone 'Africa/Lagos')::date;
  fulls jsonb:='[{"brewery":"NB","quantity":3}]';
  bare jsonb:=jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1));
  loose jsonb;
  basecrate integer; basebottle integer; basefull bigint; got jsonb;
begin
  if exists(select from private.customer_return_v2_gate) then raise exception 'Candidate install enrolled a depot'; end if;
  if has_function_privilege('anon','public.record_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','private.record_customer_return_v2_physical(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)','EXECUTE')
    then raise exception 'Unexpected public access to candidate writer'; end if;
  if has_table_privilege('authenticated','private.customer_return_v2_gate','INSERT')
    or has_table_privilege('authenticated','private.customer_return_v2_stock_context','INSERT')
    then raise exception 'Authenticated can manufacture a return grant or context'; end if;
  select user_id into strict own from private.business_memberships where business_id=d and member_kind='owner' and status='active';
  select user_id into strict foreign_owner from private.business_memberships where business_id=other and member_kind='owner' and status='active';
  select bottle_type into strict kind from public.products
   where business_id=d and bottles_returnable and bottle_type is not null order by bottle_type limit 1;
  loose:=jsonb_build_array(jsonb_build_object('bottleType',kind,'quantity',4));
  select coalesce((select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate),0) into basecrate;
  select coalesce((select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind),0) into basebottle;
  select coalesce(sum(quantity),0) into basefull from private.brewery_surplus_empty_stock where business_id=d and brewery='NB';

  perform set_config('request.jwt.claim.sub',own::text,true);
  execute 'set local role authenticated';
  if public.can_record_customer_return_v2(d) then raise exception 'No enrollment should mean unavailable'; end if;
  begin
    perform public.record_customer_return_v2(d,c,blocked,dt,fulls,bare,loose,'[]',null);
    raise exception 'Writer allowed a disabled depot';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  insert into private.customer_return_v2_gate(business_id,enabled) values(d,true);
  perform set_config('request.jwt.claim.sub',foreign_owner::text,true);
  execute 'set local role authenticated';
  if public.can_record_customer_return_v2(d) then raise exception 'Other owner can use scoped return'; end if;
  begin
    perform public.record_customer_return_v2(d,c,blocked,dt,fulls,bare,loose,'[]',null);
    raise exception 'Writer accepted cross-depot owner';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',own::text,true);
  if not public.can_record_customer_return_v2(d) or public.can_record_customer_return_v2(other) then
    raise exception 'Scope check did not follow owner and exact depot'; end if;
  got:=public.record_customer_return_v2(d,c,req,dt,fulls,bare,loose,'[]',null);
  if got->>'stockPostingVersion' is distinct from '2' or got->>'requestId' is distinct from req::text
    or got is distinct from public.record_customer_return_v2(d,c,req,dt,fulls,bare,loose,'[]',null)
    then raise exception 'Unexpected exact authenticated return retry'; end if;
  execute 'reset role';
  if (select sum(quantity) from private.brewery_surplus_empty_stock where business_id=d and brewery='NB')<>basefull+3
     or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from basecrate+1
     or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type=kind) is distinct from basebottle+4
     or exists(select from private.customer_empty_intake_receipts where business_id=d and request_id=blocked)
    then raise exception 'Scoped return affected the incorrect stock or invoked another writing path'; end if;
  update private.customer_return_v2_gate set enabled=false where business_id=d;
  execute 'set local role authenticated';
  if public.can_record_customer_return_v2(d) then raise exception 'Disabled scoped return is still available'; end if;
  execute 'reset role';
  raise notice 'PASS staged candidate: install enrolls nobody, owned scope only, no web gate access, real authenticated mixed stock and exact retry, disable denies capability';
end $gate$;
rollback;
