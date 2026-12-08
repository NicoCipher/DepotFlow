-- Run only against the disposable checkout fixture, then roll back.
begin;
do $rehearsal$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 other_depot constant uuid:='a7300000-0000-4000-9000-000000000002';
 owner_id constant uuid:='a7300000-0000-4000-8000-000000000002';
 other_id constant uuid:='a7300000-0000-4000-8000-000000000003';
 req constant uuid:='a7300000-0000-4000-9000-000000000192';
 p constant uuid:='a7300000-0000-4000-9000-000000000041';
 lines jsonb; returned jsonb; saved jsonb; stock integer;
begin
 if has_function_privilege('authenticated','private.depot_has_reviewed_activation(uuid)','execute')
   or has_function_privilege('anon','public.depot_original_checkout_access(uuid)','execute')
 then raise exception 'Unexpected checkout privileges'; end if;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 if public.depot_original_checkout_access(d) is distinct from 'ready'
 then raise exception 'Installation interrupted the active pilot'; end if;
 update private.full_checkout_pilot set enabled=false,business_id=null where singleton;
 if private.lock_full_checkout_pilot(d) then raise exception 'Installation enabled a new depot'; end if;
 update private.depot_checkout_rollout set enabled=true where singleton;
 if private.lock_full_checkout_pilot(d) then raise exception 'Unreviewed active depot was eligible'; end if;

 -- Reproduce the durable evidence written by the standard activation RPC.
 -- This fixture is already active and stocked; the real activation is tested separately.
 insert into private.business_opening_activations(business_id,request_id,actor_id,review_request_id,review_token,snapshot)
 values(d,req,owner_id,req,repeat('0',32),'{}');
 if public.depot_original_checkout_access(d) is distinct from 'ready'
   or not public.can_record_business_sale(d) or not public.can_record_business_customer_payment(d)
   or not public.can_receive_business_stock(d)
 then raise exception 'Reviewed active owner cannot open standard depot tools'; end if;
 if private.lock_full_checkout_pilot(other_depot) then raise exception 'Another unreviewed depot became eligible'; end if;
 update private.businesses set status='setup' where id=d;
 if private.lock_full_checkout_pilot(d) or public.depot_original_checkout_access(d) is distinct from 'not_selected'
 then raise exception 'A depot still in setup was eligible'; end if;
 update private.businesses set status='active' where id=d;

 select total_bottles into strict stock from public.stock where business_id=d and product_id=p;
 select jsonb_build_array(jsonb_build_object(
  'productId',id,'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',1),
  'expected',jsonb_build_object('full',full_crate_price,'half',half_crate_price,'quarter',quarter_crate_price,
    'bottle',bottle_price,'size',bottles_per_crate,'crate',crate_type_id,'returnable',bottles_returnable,
    'bottleType',bottle_type,'stock',stock),'cratesTaken',0,'returnedCrates',0,'returnedBottles',1)),
  jsonb_build_array(jsonb_build_object('bottleType',bottle_type,'quantity',1))
 into strict lines,returned from public.products where id=p and business_id=d;
 perform set_config('request.jwt.claim.sub',other_id::text,true);
 if public.depot_original_checkout_access(d) is distinct from 'not_selected'
 then raise exception 'Another owner saw depot checkout'; end if;
 begin
  perform public.save_walk_in_sale(d,req,current_date,500,'transfer',lines,'[]',returned);
  raise exception 'Another owner posted to this depot';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 saved:=public.save_walk_in_sale(d,req,current_date,500,'transfer',lines,'[]',returned);
 if not saved @> '{"total":500,"paid":500,"owing":0,"customer":null}'
  or public.save_walk_in_sale(d,req,current_date,500,'transfer',lines,'[]',returned) is distinct from saved
  or (select total_bottles from public.stock where business_id=d and product_id=p)<>stock-1
 then raise exception 'Reviewed depot did not save and replay exactly once'; end if;

 update private.full_checkout_pilot set business_id=d,enabled=false where singleton;
 if private.lock_full_checkout_pilot(d) then raise exception 'General rollout bypassed pilot pause'; end if;
 update private.full_checkout_pilot set business_id=null where singleton;
 update private.depot_checkout_rollout set enabled=false where singleton;
 if public.depot_original_checkout_access(d) is distinct from 'paused'
  or private.lock_full_checkout_pilot(d)
  or not public.check_business_deposit_sale_request(d,req,false) @> '{"status":"saved","total":500}'
 then raise exception 'Pausing did not stop fresh writes and preserve saved receipt recovery'; end if;
end;
$rehearsal$;
rollback;
