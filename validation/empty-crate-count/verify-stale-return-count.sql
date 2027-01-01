-- Rollback-only real return/count regression in the existing synthetic depot.
savepoint stale_return_count;
do $stale$
declare
 d uuid:='a7300000-0000-4000-9000-000000000001';
 c uuid:='a7300000-0000-4000-9000-000000000051';
 crate uuid:='a7300000-0000-4000-9000-000000000031';
 actor uuid:='a7300000-0000-4000-8000-000000000002';
 stale uuid:='a7300000-0000-4000-9000-00000000d993';
 returned uuid:='a7300000-0000-4000-9000-00000000d994';
 dt date:=current_date;
 initial int; prior_count bigint; prior_return bigint; received jsonb; saved jsonb;
begin
 perform set_config('request.jwt.claim.sub',actor::text,true);
 update private.business_crate_count_gate set enabled=true where singleton;
 update private.business_bottle_count_gate set enabled=true where singleton;
 insert into private.customer_return_v2_gate(business_id,enabled) values(d,true);
 select coalesce((select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate),0) into initial;
 execute 'set local role authenticated';
 begin
  perform public.count_business_empty_crates(d,'a7300000-0000-4000-9000-00000000d991',crate,20,initial,dt);
  raise exception 'Direct active count accepted without selected owner scope' using errcode='PT001';
 exception when insufficient_privilege then
  if sqlerrm<>'New counts are paused for this depot' then raise; end if;
 end;
 execute 'reset role';
 if coalesce((select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate),0)<>initial
 or exists(select 1 from private.business_empty_crate_counts where business_id=d and request_id='a7300000-0000-4000-9000-00000000d991')
 then raise exception 'Denied direct count changed physical stock'; end if;
 -- Setup is not affected by the active-depot screen scope.
 update private.businesses set status='setup' where id=d;
 execute 'set local role authenticated';
 perform public.count_business_empty_crates(d,'a7300000-0000-4000-9000-00000000d990',crate,20,initial,dt);
 execute 'reset role';
 update private.businesses set status='active' where id=d;
 insert into private.empty_crate_count_screen_gate(business_id,enabled) values(d,true);
 execute 'set local role authenticated';
 perform public.owner_count_empty_crates_from_screen(d,'a7300000-0000-4000-9000-00000000d992',crate,20,20,dt);
 execute 'reset role';
 select count(*) into prior_count from private.business_empty_crate_counts where business_id=d;
 select count(*) into prior_return from private.customer_return_v2_stock_receipts where business_id=d;
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>20
 then raise exception 'The reviewed ordinary count did not show 20'; end if;
 -- A real, independently posted customer return arrives before confirmation.
 execute 'set local role authenticated';
 received:=public.record_customer_return_v2(d,c,returned,dt,'[]',
   jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1)),'[]','[]',null);
 begin
   perform public.owner_count_empty_crates_from_screen(d,stale,crate,17,20,dt);
   raise exception 'Stale count overwrote a real return' using errcode='PT001';
 exception when invalid_parameter_value then
   if sqlerrm<>'Empty crate counts changed. Refresh and check again.' then raise; end if;
 end;
 if public.owner_read_empty_crate_count_receipt(d,stale)<>jsonb_build_object('status','unknown')
 then raise exception 'Missing correction was reported as saved'; end if;
 saved:=public.close_business_empty_crate_count(d,stale);
 if saved<>jsonb_build_object('status','closed','businessId',d,'requestId',stale)
 then raise exception 'Authoritative count closure did not identify the exact request'; end if;
 if public.owner_read_empty_crate_count_receipt(d,stale) is distinct from saved
 then raise exception 'Read-only receipt did not recover the committed exact closed fence'; end if;
 execute 'reset role';
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>21
 or (select count(*) from private.business_empty_crate_counts where business_id=d)<>prior_count
 or (select count(*) from private.customer_return_v2_stock_receipts where business_id=d)<>prior_return+1
 or not exists(select 1 from private.customer_return_v2_stock_receipts where business_id=d and request_id=returned)
 or exists(select 1 from private.business_empty_crate_counts where business_id=d and request_id=stale)
 then raise exception 'Stale correction changed stock, return receipt or count history'; end if;
 -- If the original displayed quantity later becomes current, the fenced
 -- original request still cannot post. Only a newly reviewed count can.
 execute 'set local role authenticated';
 perform public.owner_count_empty_crates_from_screen(d,'a7300000-0000-4000-9000-00000000d995',crate,20,21,dt);
 begin
   perform public.owner_count_empty_crates_from_screen(d,stale,crate,17,20,dt);
   raise exception 'Closed original request was reused' using errcode='PT001';
 exception when check_violation then
   if sqlerrm<>'This empty-crate count was closed and cannot be saved' then raise; end if;
 end;
 execute 'reset role';
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>20
 or (select count(*) from private.business_empty_crate_counts where business_id=d)<>prior_count+1
 or exists(select 1 from private.business_empty_crate_counts where business_id=d and request_id=stale)
 then raise exception 'Closed correction caused a late write'; end if;
end
$stale$;
rollback to savepoint stale_return_count;
release savepoint stale_return_count;
