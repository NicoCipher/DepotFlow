begin;
do $test$
declare
 d uuid:='a7300000-0000-4000-9000-000000000001';
 a uuid:='a7300000-0000-4000-8000-000000000002';
 r uuid:=gen_random_uuid();
 counts jsonb:='{"NB":88,"IB":105,"GN":21}';
 before_counts jsonb;
begin
 insert into private.owner_starting_stock_receipts(business_id,actor_id,token,receipt)
 values(d,a,'disposable-opening-fixture','{}');
 insert into private.owner_opening_return_receipts(business_id,actor_id,token,receipt)
 values(d,a,'disposable-opening-fixture',jsonb_build_object('state','posted','sourceRevision',r,
   'counts','{"NB":{"complete:nb":88,"bottle:loose":9},"IB":{"complete:ib":105,"crate:bare":3},"GN":{"complete:gn":21}}'::jsonb));
 insert into private.owner_opening_return_reserve(business_id,brewery,source_key,disposition,observed_quantity)
 values(d,'IB','complete:ib','brewery_pool',105),(d,'NB','complete:nb','brewery_pool',88),
 (d,'GN','complete:gn','brewery_pool',21),(d,'NB','bottle:loose','unlinked',9);
 before_counts:=private.available_brewery_return_sets(d);
 if private.carry_forward_confirmed_opening_brewery_stock(d,r,counts,'disposable approval') is distinct from counts then
   raise exception 'Opening carry-forward returned wrong values';
 end if;
 if private.carry_forward_confirmed_opening_brewery_stock(d,r,counts,'disposable retry') is distinct from counts then
   raise exception 'Opening carry-forward retry returned wrong values';
 end if;
 if (select count(*) from private.opening_brewery_stock_carry_forward where business_id=d)<>3
    or (select coalesce(sum(quantity),0) from private.opening_brewery_stock_carry_forward where business_id=d)<>214
    or (private.available_brewery_return_sets(d)->>'IB')::int<>coalesce((before_counts->>'IB')::int,0)+105
    or (private.available_brewery_return_sets(d)->>'NB')::int<>coalesce((before_counts->>'NB')::int,0)+88
    or (private.available_brewery_return_sets(d)->>'GN')::int<>coalesce((before_counts->>'GN')::int,0)+21 then
   raise exception 'Opening stock was omitted or counted twice: before %, after %',before_counts,private.available_brewery_return_sets(d);
 end if;
 begin
   perform private.carry_forward_confirmed_opening_brewery_stock(d,r,'{"IB":106}','disposable approval');
   raise exception 'Over-count accepted';
 exception when invalid_parameter_value then null; end;
 begin
   perform private.carry_forward_confirmed_opening_brewery_stock(d,gen_random_uuid(),'{"IB":105}','disposable approval');
   raise exception 'Stale revision accepted';
 exception when invalid_parameter_value then null; end;
 begin
   perform private.carry_forward_confirmed_opening_brewery_stock(d,r,'{"IB":104}','disposable approval');
   raise exception 'Changed repeat accepted';
 exception when unique_violation then null; end;
 if has_function_privilege('authenticated','private.carry_forward_confirmed_opening_brewery_stock(uuid,uuid,jsonb,text)','execute')
   or has_function_privilege('service_role','private.carry_forward_confirmed_opening_brewery_stock(uuid,uuid,jsonb,text)','execute') then
   raise exception 'Opening reconciliation must remain admin-only';
 end if;
end;
$test$;
rollback;
