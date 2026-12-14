-- Full disposable checkout baseline only. These are seeded receipt fixtures,
-- not synthetic calls to operational purchase APIs. No live service permitted.
begin;
do $setup$
declare
 d uuid:='a7300000-0000-4000-9000-000000000002';
 other uuid:='a7300000-0000-4000-9000-000000000001';
 rid uuid:='b0050000-0000-4000-9000-000000000001';
 pending uuid:='b0050000-0000-4000-9000-000000000002';
 a uuid; b uuid; legacy_app uuid; legacy_owner uuid; first_day date:='2026-12-01'; receipt jsonb;
begin
 select user_id into strict a from private.business_memberships where business_id=d and status='active' and member_kind='owner';
 select user_id into strict b from private.business_memberships where business_id=other and status='active' and member_kind='owner';
 select lb.id,m.user_id into strict legacy_app,legacy_owner
 from private.businesses lb join private.business_memberships m on m.business_id=lb.id
 join private.shop_owner so on so.user_id=m.user_id
 where lb.legacy_singleton and lb.status='active' and m.status='active' and m.member_kind='owner';
 perform set_config('test.purchase_link_legacy',legacy_app::text,false);
 perform set_config('test.purchase_link_legacy_owner',legacy_owner::text,false);
 perform set_config('test.purchase_link_actor',a::text,false);
 perform set_config('test.purchase_link_other',b::text,false);
 receipt:=jsonb_build_object('id',rid,'receivedOn',first_day,'total',8425,'lines',jsonb_build_array(
   jsonb_build_object('productId','b0050000-0000-4000-9000-000000000041','name','Big Ice','crates',0,'looseBottles',6,
    'bottlesPerCrate',12,'costPerCrate',16850,'subtotal',8425,'returnable',true,'fullCratesOut',0,'extraCratesOut',1,'emptyBottlesOut',5)));
 perform set_config('test.purchase_link_receipt',receipt::text,false);
 insert into private.stock_deliveries(business_id,request_id,owner_id,received_on,submitted_lines,receipt,created_at)
 values(d,rid,a,first_day,'[]',receipt,'2026-12-02T10:15:00Z'),
       (other,rid,b,first_day,'[]',jsonb_set(receipt,'{total}','99999'),'2026-12-02T11:15:00Z'),
       (legacy_app,rid,legacy_owner,first_day,'[]',jsonb_set(receipt,'{total}','5525'),'2026-12-02T12:15:00Z');
 insert into private.stock_deliveries(business_id,request_id,owner_id,received_on,submitted_lines,receipt,created_at)
 select d,x,a,first_day+1,'[]',jsonb_set(jsonb_set(receipt,'{id}',to_jsonb(x)),'{receivedOn}',to_jsonb(first_day+1)),'2026-12-03T10:15:00Z'::timestamptz + n*interval '1 second'
 from generate_series(1,31) n cross join lateral (select gen_random_uuid() x where n>0) u;
 insert into private.stock_delivery_attempts(business_id,owner_id,request_id,received_on,lines) values(d,a,pending,first_day,'[]')
 on conflict (business_id,owner_id) do update set request_id=excluded.request_id,received_on=excluded.received_on,lines=excluded.lines;
 if (select count(*) from private.stock_delivery_attempts where business_id=d and request_id=rid)<>0
 then raise exception 'The old receipt must have no active attempt';end if;
end $setup$;
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.purchase_link_actor'),true);
do $old$
declare d uuid:='a7300000-0000-4000-9000-000000000002'; rid text:='b0050000-0000-4000-9000-000000000001'; result jsonb;
begin
 result:=public.owner_purchase_records(d);
 if jsonb_array_length(result)<>31 or exists(select from jsonb_array_elements(result) item where item#>>'{receipt,id}'=rid)
 then raise exception 'Expected old receipt to be outside initial day-sorted page'; end if;
 if public.owner_purchase_records(d,date '2026-12-01')#>>'{0,receipt,id}' is distinct from rid
 then raise exception 'Date filter no longer finds the old receipt'; end if;
end $old$;
rollback;

begin read only;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.purchase_link_actor'),true);
do $check$
declare
 d uuid:='a7300000-0000-4000-9000-000000000002';
 other uuid:='a7300000-0000-4000-9000-000000000001';
 rid uuid:='b0050000-0000-4000-9000-000000000001';
 pending uuid:='b0050000-0000-4000-9000-000000000002';
 got jsonb;
begin
 got:=public.owner_purchase_receipt(d,rid);
 if got->'receipt' is distinct from current_setting('test.purchase_link_receipt')::jsonb
  or (got->>'createdAt')::timestamptz is distinct from '2026-12-02T10:15:00Z'::timestamptz
 then raise exception 'Exact saved receipt was changed or lost after attempt cleared'; end if;
 if public.owner_purchase_receipt(d,pending) is not null then raise exception 'Pending attempt appeared as receipt'; end if;
 begin perform public.owner_purchase_receipt(other,rid); raise exception 'Other business matched same UUID';
 exception when insufficient_privilege then null; end;
 begin perform public.owner_purchase_receipt(null,rid); raise exception 'Active tenant crossed into legacy';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.owner_purchase_receipt(uuid,uuid)','EXECUTE')
    or has_function_privilege('service_role','public.owner_purchase_receipt(uuid,uuid)','EXECUTE')
 then raise exception 'Private purchase receipt exposed'; end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.purchase_link_legacy_owner'),true);
 got:=public.owner_purchase_receipt(null,rid);
 if got#>>'{receipt,total}' is distinct from '5525' then raise exception 'Legacy owner could not open its own receipt'; end if;
 begin perform public.owner_purchase_receipt(current_setting('test.purchase_link_legacy')::uuid,rid);
  raise exception 'Legacy business ID was accepted as multi-depot';
 exception when insufficient_privilege then null; end;
end $check$;
rollback;

begin;
update private.business_memberships set status='disabled' where user_id=current_setting('test.purchase_link_actor')::uuid
 and business_id='a7300000-0000-4000-9000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.purchase_link_actor'),true);
do $revoked$
begin
 begin perform public.owner_purchase_receipt('a7300000-0000-4000-9000-000000000002','b0050000-0000-4000-9000-000000000001');
 raise exception 'Revoked owner read historical receipt';
 exception when insufficient_privilege then null; end;
end $revoked$;
rollback;
